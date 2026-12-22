const { z } = require('zod');
const { withTransaction } = require('../db');
const { hashPassword } = require('./auth');

/**
 * Operator-only bootstrap for the very first account on an empty database.
 *
 * This is deliberately not an HTTP endpoint and not a shortcut around the
 * normal invitation flow: it creates one verified account and nothing else.
 * The person then signs in and creates the first patient profile through the
 * existing UI, becoming that profile's owner.
 *
 * Concurrency rule: the empty check and the insert run inside one
 * transaction holding a transaction-scoped advisory lock, so two attempts
 * (same or different emails) cannot both succeed. The loser blocks until the
 * winner commits or rolls back, then observes the existing account and is
 * refused. Any failure rolls the whole transaction back.
 */
const FIRST_ACCOUNT_LOCK_KEY = 814724;

const firstAccountSchema = z
  .object({
    email: z.string().trim().email().max(320),
    name: z.string().trim().min(1).max(200),
    password: z.string().min(12).max(200),
    operatorVerifiedEmail: z.boolean(),
    targetDatabase: z.string().trim().min(1).max(200),
  })
  .strict();

class FirstAccountError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'FirstAccountError';
    this.code = code;
  }
}

async function createFirstAccount(input) {
  const { email, name, password, operatorVerifiedEmail, targetDatabase } =
    firstAccountSchema.parse(input);

  if (!operatorVerifiedEmail) {
    throw new FirstAccountError(
      'The operator must independently verify that the recipient controls this email address',
      'email_verification_required'
    );
  }

  // Hash before taking the lock so the advisory lock is held only for the
  // short check-and-insert transaction.
  const passwordHash = await hashPassword(password);

  return withTransaction(async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [FIRST_ACCOUNT_LOCK_KEY]);

    // Explicit target confirmation: the connected database must be the one
    // the operator named. This runs before any write, inside the
    // transaction, so a mismatch leaves the database untouched.
    const { rows: databaseRows } = await client.query(
      'SELECT current_database() AS database'
    );
    if (databaseRows[0].database !== targetDatabase) {
      throw new FirstAccountError(
        'The connected database does not match the confirmed target. Refusing to create an account.',
        'target_mismatch'
      );
    }

    const { rows: existing } = await client.query('SELECT 1 FROM accounts LIMIT 1');
    if (existing[0]) {
      throw new FirstAccountError(
        'An account already exists. First-account provisioning is only for an empty database.',
        'account_exists'
      );
    }

    let account;
    try {
      const { rows } = await client.query(
        `INSERT INTO accounts (email, password_hash, display_name, email_verified_at)
         VALUES ($1, $2, $3, now())
         RETURNING id, email, display_name`,
        [email, passwordHash, name]
      );
      account = rows[0];
    } catch (error) {
      if (error.code === '23505') {
        throw new FirstAccountError(
          'An account with this email address already exists.',
          'account_exists'
        );
      }
      throw error;
    }

    return {
      account: {
        id: account.id,
        email: account.email,
        name: account.display_name,
      },
      database: targetDatabase,
    };
  });
}

module.exports = { createFirstAccount, FirstAccountError };
