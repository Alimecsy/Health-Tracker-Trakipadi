const { query } = require('../db');
const { HttpError } = require('./errors');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

async function loadProfileAccess(req, res, next) {
  try {
    const { profileId } = req.params;

    if (!isUuid(profileId)) {
      throw new HttpError(404, 'Profile not found', 'profile_not_found');
    }

    const { rows } = await query(
      `SELECT p.id,
              p.display_name,
              m.role
       FROM patient_profiles p
       JOIN profile_memberships m ON m.profile_id = p.id
       WHERE p.id = $1
         AND m.account_id = $2
         AND m.revoked_at IS NULL
         AND p.archived_at IS NULL`,
      [profileId, req.account.id]
    );

    const row = rows[0];
    if (!row) {
      // Do not reveal whether the profile exists to a non-member.
      throw new HttpError(404, 'Profile not found', 'profile_not_found');
    }

    req.profile = { id: row.id, displayName: row.display_name };
    req.membership = { role: row.role };
    next();
  } catch (error) {
    next(error);
  }
}

function requireWriteAccess(req, res, next) {
  if (req.membership?.role === 'owner' || req.membership?.role === 'recorder') {
    next();
    return;
  }
  next(new HttpError(403, 'You do not have permission to change this profile', 'read_only'));
}

function requireOwner(req, res, next) {
  if (req.membership?.role === 'owner') {
    next();
    return;
  }
  next(new HttpError(403, 'Only the profile owner can do this', 'owner_only'));
}

function canModifyObservation(membership, observation, accountId) {
  if (membership.role === 'owner') return true;
  if (membership.role === 'recorder') return observation.author_account_id === accountId;
  return false;
}

module.exports = {
  isUuid,
  loadProfileAccess,
  requireWriteAccess,
  requireOwner,
  canModifyObservation,
};
