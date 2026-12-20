/**
 * Synthetic fixtures. Never use these accounts or readings for real people.
 * Idempotent: safe to run repeatedly against a development or test database.
 */
const bcrypt = require('bcryptjs');
const { withTransaction } = require('../db');

const ACCOUNTS = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'owner@example.test',
    name: 'Amina Owner',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    email: 'viewer@example.test',
    name: 'Ben Viewer',
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    email: 'recorder@example.test',
    name: 'Chidi Recorder',
  },
  {
    id: '44444444-4444-4444-8444-444444444444',
    email: 'outsider@example.test',
    name: 'Dara Outsider',
  },
];

const MARGARET_PROFILE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TOM_PROFILE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function clientObservationId(index) {
  return `c0000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

async function upsertAccount(client, account, passwordHash) {
  const { rows } = await client.query(
    `INSERT INTO accounts (id, email, password_hash, display_name, email_verified_at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (email) DO UPDATE
       SET display_name = EXCLUDED.display_name,
           password_hash = EXCLUDED.password_hash,
           email_verified_at = now(),
           disabled_at = NULL
     RETURNING id`,
    [account.id, account.email, passwordHash, account.name]
  );
  return rows[0].id;
}

async function upsertProfile(client, id, displayName, createdBy) {
  await client.query(
    `INSERT INTO patient_profiles (id, display_name, created_by_account_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`,
    [id, displayName, createdBy]
  );
}

async function upsertMembership(client, profileId, accountId, role, grantedBy) {
  await client.query(
    `INSERT INTO profile_memberships (profile_id, account_id, role, granted_by_account_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (profile_id, account_id) WHERE revoked_at IS NULL
     DO UPDATE SET role = EXCLUDED.role,
                   granted_by_account_id = EXCLUDED.granted_by_account_id,
                   revoked_at = NULL`,
    [profileId, accountId, role, grantedBy]
  );
}

async function insertObservation(client, profileId, authorId, index, kind, measuredAt, values) {
  await client.query(
    `INSERT INTO observations (
       profile_id, author_account_id, client_observation_id, kind, measured_at,
       waking_date, notes,
       bp_systolic_mmhg, bp_diastolic_mmhg, pulse_bpm,
       glucose_mgdl, glucose_meal_context, temperature_celsius, sleep_quality
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     ON CONFLICT (profile_id, client_observation_id) WHERE client_observation_id IS NOT NULL
     DO NOTHING`,
    [
      profileId,
      authorId,
      clientObservationId(index),
      kind,
      measuredAt,
      values.wakingDate ?? null,
      'Synthetic development fixture',
      values.bpSystolic ?? null,
      values.bpDiastolic ?? null,
      values.pulse ?? null,
      values.glucose ?? null,
      values.glucoseMealContext ?? null,
      values.temperatureCelsius ?? null,
      values.sleepQuality ?? null,
    ]
  );
}

async function seedFixtures({ password }) {
  if (!password) {
    throw new Error('A seed password is required');
  }

  const passwordHash = await bcrypt.hash(password, 12);
  let observationCount = 0;

  await withTransaction(async (client) => {
    const accountIds = {};
    for (const account of ACCOUNTS) {
      accountIds[account.email] = await upsertAccount(client, account, passwordHash);
    }

    const ownerId = accountIds['owner@example.test'];
    const viewerId = accountIds['viewer@example.test'];
    const recorderId = accountIds['recorder@example.test'];
    const outsiderId = accountIds['outsider@example.test'];

    await upsertProfile(client, MARGARET_PROFILE_ID, 'Margaret Example', ownerId);
    await upsertProfile(client, TOM_PROFILE_ID, 'Tom Example', outsiderId);

    await upsertMembership(client, MARGARET_PROFILE_ID, ownerId, 'owner', ownerId);
    await upsertMembership(client, MARGARET_PROFILE_ID, viewerId, 'viewer', ownerId);
    await upsertMembership(client, MARGARET_PROFILE_ID, recorderId, 'recorder', ownerId);
    await upsertMembership(client, TOM_PROFILE_ID, outsiderId, 'owner', outsiderId);

    const today = new Date();
    let index = 1;

    for (let dayOffset = 0; dayOffset < 10; dayOffset += 1) {
      const day = new Date(today);
      day.setUTCDate(day.getUTCDate() - dayOffset);

      const morning = new Date(day);
      morning.setUTCHours(7, 30, 0, 0);

      const evening = new Date(day);
      evening.setUTCHours(19, 0, 0, 0);

      await insertObservation(
        client,
        MARGARET_PROFILE_ID,
        dayOffset % 2 === 0 ? ownerId : recorderId,
        index++,
        'blood_pressure',
        morning,
        {
          bpSystolic: 118 + ((dayOffset * 3) % 18),
          bpDiastolic: 74 + ((dayOffset * 2) % 10),
          pulse: 66 + ((dayOffset * 4) % 14),
        }
      );
      observationCount += 1;

      if (dayOffset % 3 === 0) {
        await insertObservation(
          client,
          MARGARET_PROFILE_ID,
          recorderId,
          index++,
          'glucose',
          evening,
          {
            glucose: 92 + ((dayOffset * 5) % 26),
            glucoseMealContext: 'fasting',
          }
        );
      } else if (dayOffset % 3 === 1) {
        await insertObservation(
          client,
          MARGARET_PROFILE_ID,
          ownerId,
          index++,
          'temperature',
          evening,
          { temperatureCelsius: 36.4 + ((dayOffset % 4) * 0.1) }
        );
      } else {
        await insertObservation(
          client,
          MARGARET_PROFILE_ID,
          ownerId,
          index++,
          'sleep_quality',
          morning,
          {
            wakingDate: morning.toISOString().slice(0, 10),
            sleepQuality: 3 + (dayOffset % 3),
          }
        );
      }
      observationCount += 1;
    }
  });

  return {
    accounts: ACCOUNTS.map((account) => account.email),
    profiles: { margaret: MARGARET_PROFILE_ID, tom: TOM_PROFILE_ID },
    observationCount,
  };
}

module.exports = {
  ACCOUNTS,
  MARGARET_PROFILE_ID,
  TOM_PROFILE_ID,
  seedFixtures,
};
