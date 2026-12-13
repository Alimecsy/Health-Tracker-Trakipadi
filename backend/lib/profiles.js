const { query } = require('../db');

async function listProfilesForAccount(accountId) {
  const { rows } = await query(
    `SELECT p.id, p.display_name, m.role
     FROM profile_memberships m
     JOIN patient_profiles p ON p.id = m.profile_id
     WHERE m.account_id = $1
       AND m.revoked_at IS NULL
       AND p.archived_at IS NULL
     ORDER BY p.created_at ASC, p.id ASC`,
    [accountId]
  );

  return rows.map((row) => ({
    id: row.id,
    displayName: row.display_name,
    role: row.role,
  }));
}

module.exports = { listProfilesForAccount };
