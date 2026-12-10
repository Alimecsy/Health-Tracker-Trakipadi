const express = require('express');
const { z } = require('zod');
const { withTransaction } = require('../db');
const { HttpError } = require('../lib/errors');
const { asyncHandler } = require('../lib/asyncHandler');
const { hashToken } = require('../lib/auth');

const router = express.Router();

const acceptSchema = z
  .object({
    token: z.string().trim().min(16).max(200),
  })
  .strict();

router.post(
  '/accept',
  asyncHandler(async (req, res) => {
    const { token } = acceptSchema.parse(req.body);
    const tokenHash = hashToken(token);

    const accepted = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT i.id,
                i.profile_id,
                i.email,
                i.role,
                i.expires_at,
                i.accepted_at,
                i.revoked_at,
                i.invited_by_account_id,
                p.display_name,
                p.archived_at
         FROM profile_invitations i
         JOIN patient_profiles p ON p.id = i.profile_id
         WHERE i.token_hash = $1
         FOR UPDATE OF i`,
        [tokenHash]
      );

      const invitation = rows[0];
      if (!invitation || invitation.revoked_at) {
        throw new HttpError(404, 'Invitation not found', 'invitation_not_found');
      }
      if (invitation.accepted_at) {
        throw new HttpError(409, 'Invitation has already been used', 'invitation_used');
      }
      if (invitation.expires_at <= new Date()) {
        throw new HttpError(410, 'Invitation has expired', 'invitation_expired');
      }
      if (invitation.archived_at) {
        throw new HttpError(410, 'This profile is no longer active', 'profile_archived');
      }
      if (invitation.email.toLowerCase() !== req.account.email.toLowerCase()) {
        throw new HttpError(
          403,
          'This invitation was issued to a different email address',
          'invitation_email_mismatch'
        );
      }

      const existing = await client.query(
        `SELECT id, revoked_at FROM profile_memberships
         WHERE profile_id = $1 AND account_id = $2
         ORDER BY created_at DESC
         LIMIT 1`,
        [invitation.profile_id, req.account.id]
      );

      if (existing.rows[0] && !existing.rows[0].revoked_at) {
        throw new HttpError(409, 'You are already a member of this profile', 'already_member');
      }

      if (existing.rows[0]) {
        await client.query(
          `UPDATE profile_memberships
           SET role = $2,
               granted_by_account_id = $3,
               revoked_at = NULL
           WHERE id = $1`,
          [existing.rows[0].id, invitation.role, invitation.invited_by_account_id]
        );
      } else {
        await client.query(
          `INSERT INTO profile_memberships
             (profile_id, account_id, role, granted_by_account_id)
           VALUES ($1, $2, $3, $4)`,
          [
            invitation.profile_id,
            req.account.id,
            invitation.role,
            invitation.invited_by_account_id,
          ]
        );
      }

      await client.query(
        `UPDATE profile_invitations
         SET accepted_at = now(), accepted_by_account_id = $2
         WHERE id = $1`,
        [invitation.id, req.account.id]
      );

      return {
        profile: {
          id: invitation.profile_id,
          displayName: invitation.display_name,
          role: invitation.role,
        },
      };
    });

    res.json(accepted);
  })
);

module.exports = router;
