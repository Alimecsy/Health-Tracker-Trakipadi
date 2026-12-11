const express = require('express');
const { query } = require('../db');
const { HttpError } = require('../lib/errors');
const { asyncHandler } = require('../lib/asyncHandler');
const { loginSchema } = require('../lib/validation');
const { accountFromRow } = require('../lib/serializers');
const { listProfilesForAccount } = require('../lib/profiles');
const {
  authenticate,
  createSession,
  revokeSession,
  verifyPassword,
} = require('../lib/auth');

const router = express.Router();

router.post(
  '/login',
  asyncHandler(async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);

    const { rows } = await query(
      `SELECT id, email, password_hash, display_name, email_verified_at, disabled_at
       FROM accounts
       WHERE email = $1`,
      [email]
    );

    const account = rows[0];
    const passwordMatches =
      account && !account.disabled_at
        ? await verifyPassword(password, account.password_hash)
        : false;

    if (!account || !passwordMatches) {
      throw new HttpError(401, 'Invalid email or password', 'invalid_credentials');
    }

    if (!account.email_verified_at) {
      throw new HttpError(403, 'Email address is not verified', 'email_unverified');
    }

    const session = await createSession(account.id);
    const profiles = await listProfilesForAccount(account.id);

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: accountFromRow(account),
      profiles,
    });
  })
);

router.post(
  '/logout',
  authenticate,
  asyncHandler(async (req, res) => {
    await revokeSession(req.sessionId, req.account.id);
    res.json({ success: true });
  })
);

router.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const profiles = await listProfilesForAccount(req.account.id);
    res.json({
      user: {
        id: req.account.id,
        name: req.account.name,
        email: req.account.email,
      },
      profiles,
    });
  })
);

module.exports = router;
