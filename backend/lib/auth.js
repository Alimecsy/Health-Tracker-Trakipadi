const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('../config');
const { query } = require('../db');
const { HttpError } = require('./errors');

const BCRYPT_ROUNDS = 12;

function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

function verifyPassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}

function hashToken(token) {
  return crypto.createHmac('sha256', config.sessionSecret).update(token).digest('hex');
}

async function createSession(accountId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + config.sessionTtlHours * 60 * 60 * 1000);

  const { rows } = await query(
    `INSERT INTO auth_sessions (account_id, token_hash, expires_at)
     VALUES ($1, $2, $3)
     RETURNING id, expires_at`,
    [accountId, hashToken(token), expiresAt]
  );

  return { token, sessionId: rows[0].id, expiresAt: rows[0].expires_at };
}

async function revokeSession(sessionId, accountId) {
  await query(
    `UPDATE auth_sessions
     SET revoked_at = now()
     WHERE id = $1 AND account_id = $2 AND revoked_at IS NULL`,
    [sessionId, accountId]
  );
}

async function authenticate(req, res, next) {
  try {
    const header = req.get('authorization') || '';
    const [scheme, token] = header.split(' ');

    if (scheme !== 'Bearer' || !token) {
      throw new HttpError(401, 'Authentication required', 'unauthenticated');
    }

    const { rows } = await query(
      `SELECT s.id AS session_id,
              a.id,
              a.email,
              a.display_name,
              a.email_verified_at,
              a.disabled_at
       FROM auth_sessions s
       JOIN accounts a ON a.id = s.account_id
       WHERE s.token_hash = $1
         AND s.revoked_at IS NULL
         AND s.expires_at > now()`,
      [hashToken(token)]
    );

    const row = rows[0];
    if (!row || row.disabled_at) {
      throw new HttpError(401, 'Session is no longer valid', 'session_expired');
    }

    req.account = {
      id: row.id,
      email: row.email,
      name: row.display_name,
      emailVerifiedAt: row.email_verified_at,
    };
    req.sessionId = row.session_id;

    // Keep last_used_at fresh without writing on every read.
    await query(
      `UPDATE auth_sessions
       SET last_used_at = now()
       WHERE id = $1 AND last_used_at < now() - interval '5 minutes'`,
      [row.session_id]
    );

    next();
  } catch (error) {
    next(error);
  }
}

module.exports = {
  hashPassword,
  verifyPassword,
  hashToken,
  createSession,
  revokeSession,
  authenticate,
};
