const { z } = require('zod');
const { withTransaction } = require('../db');
const { hashPassword } = require('./auth');

/**
 * Operator-assisted provisioning for a first-time invitee.
 *
 * The pilot has no self-registration. An owner invites an email address, then
 * the operator independently verifies that the recipient controls that inbox
 * and creates a verified account. The owner-shared invitation code is never
 * used as proof of email ownership and is not consumed here; the recipient
 * still signs in and accepts it normally.
 */
const provisionSchema = z
  .object({
    email: z.string().trim().email().max(320),
    name: z.string().trim().min(1).max(200),
    password: z.string().min(12).max(200),
    operatorVerifiedEmail: z.boolean(),
  })
  .strict();

class ProvisioningError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'ProvisioningError';
    this.code = code;
  }
}

async function provisionInvitedAccount(input) {
  const { email, name, password, operatorVerifiedEmail } = provisionSchema.parse(input);

  if (!operatorVerifiedEmail) {
    throw new ProvisioningError(
      'The operator must independently verify that the recipient controls this email address',
      'email_verification_required'
    );
  }

  const passwordHash = await hashPassword(password);

  return withTransaction(async (client) => {
    const { rows: existingAccounts } = await client.query(
      'SELECT 1 FROM accounts WHERE email = $1',
      [email]
    );

    if (existingAccounts[0]) {
      throw new ProvisioningError(
        'An account with this email address already exists',
        'account_exists'
      );
    }

    // Provisioning is invite-only: there must be at least one usable
    // invitation for this exact email address. The row lock keeps an
    // acceptance or cancellation from racing the account creation.
    const { rows: invitations } = await client.query(
      `SELECT 1
       FROM profile_invitations i
       JOIN patient_profiles p ON p.id = i.profile_id
       WHERE i.email = $1
         AND i.accepted_at IS NULL
         AND i.revoked_at IS NULL
         AND i.expires_at > now()
         AND p.archived_at IS NULL
       FOR UPDATE OF i`,
      [email]
    );

    if (invitations.length === 0) {
      throw new ProvisioningError(
        'No outstanding invitation exists for this email address',
        'invitation_required'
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
        throw new ProvisioningError(
          'An account with this email address already exists',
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
      invitationCount: invitations.length,
    };
  });
}

module.exports = { ProvisioningError, provisionInvitedAccount };
