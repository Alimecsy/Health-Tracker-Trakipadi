const express = require('express');
const { withTransaction } = require('../db');
const { asyncHandler } = require('../lib/asyncHandler');
const { createProfileSchema } = require('../lib/validation');
const { listProfilesForAccount } = require('../lib/profiles');
const { loadProfileAccess } = require('../lib/access');
const observationsRouter = require('./observations');
const reportsRouter = require('./reports');
const membersRouter = require('./members');

const router = express.Router();

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const profiles = await listProfilesForAccount(req.account.id);
    res.json({ profiles });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const { displayName } = createProfileSchema.parse(req.body);

    const profile = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO patient_profiles (display_name, created_by_account_id)
         VALUES ($1, $2)
         RETURNING id, display_name`,
        [displayName, req.account.id]
      );

      await client.query(
        `INSERT INTO profile_memberships (profile_id, account_id, role, granted_by_account_id)
         VALUES ($1, $2, 'owner', $2)`,
        [rows[0].id, req.account.id]
      );

      return { id: rows[0].id, displayName: rows[0].display_name, role: 'owner' };
    });

    res.status(201).json({ profile });
  })
);

router.get(
  '/:profileId',
  loadProfileAccess,
  asyncHandler(async (req, res) => {
    res.json({ profile: req.profile, role: req.membership.role });
  })
);

router.use('/:profileId/observations', loadProfileAccess, observationsRouter);
router.use('/:profileId/reports', loadProfileAccess, reportsRouter);
router.use('/:profileId/members', loadProfileAccess, membersRouter);

module.exports = router;
