const express = require('express');
const { randomUUID } = require('crypto');
const { z } = require('zod');
const { query, withTransaction } = require('../db');
const { HttpError } = require('../lib/errors');
const { asyncHandler } = require('../lib/asyncHandler');
const { requireOwner, isUuid } = require('../lib/access');
const { hashToken } = require('../lib/auth');

const router = express.Router({ mergeParams: true });

const invitationSchema = z
  .object({
    email: z.string().trim().email().max(320),
    role: z.enum(['viewer', 'recorder']).default('viewer'),
  })
  .strict();

const roleSchema = z
  .object({
    role: z.enum(['viewer', 'recorder']),
  })
  .strict();

const INVITATION_TTL_DAYS = 7;

function invitationFromRow(row) {
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    expiresAt: row.expires_at.toISOString(),
    createdAt: row.created_at.toISOString(),
  };
}

// Owners see who can currently read or add to the profile.
router.get(
  '/',
  requireOwner,
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT m.account_id,
              a.email,
              a.display_name,
              m.role,
              m.created_at AS granted_at
       FROM profile_memberships m
       JOIN accounts a ON a.id = m.account_id
       WHERE m.profile_id = $1 AND m.revoked_at IS NULL
       ORDER BY m.role = 'owner' DESC, m.created_at ASC`,
      [req.profile.id]
    );

    res.json({
      members: rows.map((row) => ({
        accountId: row.account_id,
        email: row.email,
        name: row.display_name,
        role: row.role,
        grantedAt: row.granted_at.toISOString(),
      })),
    });
  })
);

// The returned token is shown once so the owner can pass it on during the pilot.
// Production onboarding will email a link instead.
router.post(
  '/invitations',
  requireOwner,
  asyncHandler(async (req, res) => {
    const { email, role } = invitationSchema.parse(req.body);
    const token = randomUUID();
    const expiresAt = new Date(Date.now() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000);

    const invitation = await withTransaction(async (client) => {
      const { rows: existingMembers } = await client.query(
        `SELECT 1
         FROM profile_memberships m
         JOIN accounts a ON a.id = m.account_id
         WHERE m.profile_id = $1
           AND m.revoked_at IS NULL
           AND a.email = $2`,
        [req.profile.id, email]
      );

      if (existingMembers[0]) {
        throw new HttpError(409, 'This person is already a member', 'already_member');
      }

      // An expired invitation is still present in the partial unique index but
      // is hidden from the owner's outstanding list. Revoke it so the owner can
      // issue a replacement instead of being stuck with invitation_exists.
      const { rows: outstanding } = await client.query(
        `SELECT id, expires_at
         FROM profile_invitations
         WHERE profile_id = $1
           AND email = $2
           AND accepted_at IS NULL
           AND revoked_at IS NULL
         FOR UPDATE`,
        [req.profile.id, email]
      );

      const current = outstanding[0];
      if (current && current.expires_at > new Date()) {
        throw new HttpError(
          409,
          'An invitation for this email is already outstanding',
          'invitation_exists'
        );
      }

      if (current) {
        await client.query(
          `UPDATE profile_invitations
           SET revoked_at = now()
           WHERE id = $1`,
          [current.id]
        );
      }

      try {
        const { rows } = await client.query(
          `INSERT INTO profile_invitations
             (profile_id, email, role, token_hash, invited_by_account_id, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, email, role, expires_at, created_at`,
          [req.profile.id, email, role, hashToken(token), req.account.id, expiresAt]
        );

        return rows[0];
      } catch (error) {
        if (error.code === '23505') {
          throw new HttpError(
            409,
            'An invitation for this email is already outstanding',
            'invitation_exists'
          );
        }
        throw error;
      }
    });

    res.status(201).json({
      invitation: invitationFromRow(invitation),
      token,
    });
  })
);

router.get(
  '/invitations',
  requireOwner,
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT id, email, role, expires_at, created_at
       FROM profile_invitations
       WHERE profile_id = $1
         AND accepted_at IS NULL
         AND revoked_at IS NULL
         AND expires_at > now()
       ORDER BY created_at ASC`,
      [req.profile.id]
    );

    res.json({ invitations: rows.map(invitationFromRow) });
  })
);

router.delete(
  '/invitations/:invitationId',
  requireOwner,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.invitationId)) {
      throw new HttpError(404, 'Invitation not found', 'invitation_not_found');
    }

    const { rowCount } = await query(
      `UPDATE profile_invitations
       SET revoked_at = now()
       WHERE id = $1
         AND profile_id = $2
         AND accepted_at IS NULL
         AND revoked_at IS NULL`,
      [req.params.invitationId, req.profile.id]
    );

    if (rowCount === 0) {
      throw new HttpError(404, 'Invitation not found', 'invitation_not_found');
    }

    res.status(204).end();
  })
);

// Owners may move a member between viewer and recorder. Ownership is not transferable here.
router.patch(
  '/:accountId',
  requireOwner,
  asyncHandler(async (req, res) => {
    const { role } = roleSchema.parse(req.body);

    if (!isUuid(req.params.accountId)) {
      throw new HttpError(404, 'Member not found', 'member_not_found');
    }

    if (req.params.accountId === req.account.id) {
      throw new HttpError(400, 'You already own this profile', 'cannot_change_own_role');
    }

    const { rows } = await query(
      `UPDATE profile_memberships m
       SET role = $3
       FROM accounts a
       WHERE m.profile_id = $1
         AND m.account_id = $2
         AND m.revoked_at IS NULL
         AND a.id = m.account_id
         AND m.role <> 'owner'
       RETURNING a.email, a.display_name`,
      [req.profile.id, req.params.accountId, role]
    );

    if (!rows[0]) {
      throw new HttpError(404, 'Member not found', 'member_not_found');
    }

    res.json({
      member: {
        accountId: req.params.accountId,
        email: rows[0].email,
        name: rows[0].display_name,
        role,
      },
    });
  })
);

// Revocation takes effect on the member's next request: every profile route
// re-reads an active membership, so an existing session cannot keep access.
router.delete(
  '/:accountId',
  requireOwner,
  asyncHandler(async (req, res) => {
    if (!isUuid(req.params.accountId)) {
      throw new HttpError(404, 'Member not found', 'member_not_found');
    }

    if (req.params.accountId === req.account.id) {
      throw new HttpError(400, 'You cannot remove the profile owner', 'cannot_remove_owner');
    }

    const removed = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `UPDATE profile_memberships
         SET revoked_at = now()
         WHERE profile_id = $1
           AND account_id = $2
           AND revoked_at IS NULL
           AND role <> 'owner'
         RETURNING id`,
        [req.profile.id, req.params.accountId]
      );

      if (rows[0]) {
        // Outstanding invitations for the removed member are no longer useful.
        await client.query(
          `UPDATE profile_invitations
           SET revoked_at = now()
           WHERE profile_id = $1
             AND email = (SELECT email FROM accounts WHERE id = $2)
             AND accepted_at IS NULL
             AND revoked_at IS NULL`,
          [req.profile.id, req.params.accountId]
        );
      }

      return Boolean(rows[0]);
    });

    if (!removed) {
      throw new HttpError(404, 'Member not found', 'member_not_found');
    }

    res.status(204).end();
  })
);

module.exports = router;
