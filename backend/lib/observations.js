const { query } = require('../db');
const { observationFromRow } = require('./serializers');

const OBSERVATION_SELECT = `
  SELECT o.id,
         o.profile_id,
         o.author_account_id,
         a.display_name AS author_name,
         o.kind,
         o.measured_at,
         to_char(o.waking_date, 'YYYY-MM-DD') AS waking_date,
         o.notes,
         o.bp_systolic_mmhg,
         o.bp_diastolic_mmhg,
         o.pulse_bpm,
         o.glucose_mgdl,
         o.glucose_meal_context,
         o.temperature_celsius,
         o.sleep_quality,
         o.client_observation_id,
         o.version,
         o.created_at,
         o.updated_at
  FROM observations o
  JOIN accounts a ON a.id = o.author_account_id
`;

function payloadValues(payload) {
  return {
    notes: payload.notes ?? null,
    bpSystolic: payload.bpSystolic ?? null,
    bpDiastolic: payload.bpDiastolic ?? null,
    pulse: payload.pulse ?? null,
    glucose: payload.glucose ?? null,
    glucoseMealContext: payload.glucoseMealContext ?? null,
    temperatureCelsius: payload.temperatureCelsius ?? null,
    sleepQuality: payload.sleepQuality ?? null,
    wakingDate: payload.wakingDate ?? null,
  };
}

async function getObservationRow(profileId, observationId) {
  const { rows } = await query(
    `${OBSERVATION_SELECT} WHERE o.profile_id = $1 AND o.id = $2`,
    [profileId, observationId]
  );
  return rows[0] || null;
}

async function listObservationRows(profileId, { start = null, end = null, kind = null, limit = 500 } = {}) {
  const conditions = ['o.profile_id = $1'];
  const params = [profileId];

  if (start) {
    params.push(start);
    const instant = `$${params.length}`;
    conditions.push(`(
      (o.kind = 'sleep_quality'
        AND o.waking_date >= (${instant}::timestamptz AT TIME ZONE 'Africa/Lagos')::date)
      OR (o.kind <> 'sleep_quality' AND o.measured_at >= ${instant})
    )`);
  }
  if (end) {
    params.push(end);
    const instant = `$${params.length}`;
    conditions.push(`(
      (o.kind = 'sleep_quality'
        AND o.waking_date <= (${instant}::timestamptz AT TIME ZONE 'Africa/Lagos')::date)
      OR (o.kind <> 'sleep_quality' AND o.measured_at <= ${instant})
    )`);
  }
  if (kind) {
    params.push(kind);
    conditions.push(`o.kind = $${params.length}`);
  }

  params.push(limit);

  const { rows } = await query(
    `${OBSERVATION_SELECT}
     WHERE ${conditions.join(' AND ')}
     ORDER BY o.measured_at DESC, o.created_at DESC
     LIMIT $${params.length}`,
    params
  );

  return rows.map(observationFromRow);
}

async function insertObservation(profileId, authorAccountId, payload) {
  const values = payloadValues(payload);
  const clientObservationId = payload.clientObservationId ?? null;

  const { rows } = await query(
    `INSERT INTO observations (
       profile_id, author_account_id, client_observation_id, kind, measured_at,
       waking_date, notes, bp_systolic_mmhg, bp_diastolic_mmhg, pulse_bpm,
       glucose_mgdl, glucose_meal_context, temperature_celsius, sleep_quality
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     ON CONFLICT (profile_id, client_observation_id)
       WHERE client_observation_id IS NOT NULL
       DO NOTHING
     RETURNING id`,
    [
      profileId,
      authorAccountId,
      clientObservationId,
      payload.kind,
      new Date(payload.measuredAt),
      values.wakingDate,
      values.notes,
      values.bpSystolic,
      values.bpDiastolic,
      values.pulse,
      values.glucose,
      values.glucoseMealContext,
      values.temperatureCelsius,
      values.sleepQuality,
    ]
  );

  if (rows[0]) {
    const observation = await getObservationRow(profileId, rows[0].id);
    return { observation: observationFromRow(observation), created: true };
  }

  // A queued offline write was retried: return the already-stored reading.
  const { rows: existing } = await query(
    `${OBSERVATION_SELECT}
     WHERE o.profile_id = $1 AND o.client_observation_id = $2`,
    [profileId, clientObservationId]
  );

  if (!existing[0]) {
    throw new Error('Observation insert conflicted without an existing row');
  }

  return { observation: observationFromRow(existing[0]), created: false };
}

async function updateObservationRow(profileId, observationId, payload, expectedVersion = null) {
  const values = payloadValues(payload);
  const params = [
    profileId,
    observationId,
    new Date(payload.measuredAt),
    values.wakingDate,
    values.notes,
    values.bpSystolic,
    values.bpDiastolic,
    values.pulse,
    values.glucose,
    values.glucoseMealContext,
    values.temperatureCelsius,
    values.sleepQuality,
  ];
  let versionCondition = '';
  if (expectedVersion !== null) {
    params.push(expectedVersion);
    versionCondition = ` AND version = $${params.length}`;
  }

  const { rowCount } = await query(
    `UPDATE observations
     SET measured_at = $3,
         waking_date = $4,
         notes = $5,
         bp_systolic_mmhg = $6,
         bp_diastolic_mmhg = $7,
         pulse_bpm = $8,
         glucose_mgdl = $9,
         glucose_meal_context = $10,
         temperature_celsius = $11,
         sleep_quality = $12,
         version = version + 1
     WHERE profile_id = $1 AND id = $2${versionCondition}`,
    params
  );

  if (rowCount === 0) {
    return { observation: null, conflict: expectedVersion !== null };
  }

  const row = await getObservationRow(profileId, observationId);
  return {
    observation: row ? observationFromRow(row) : null,
    conflict: false,
  };
}

async function deleteObservationRow(profileId, observationId) {
  const { rowCount } = await query(
    'DELETE FROM observations WHERE profile_id = $1 AND id = $2',
    [profileId, observationId]
  );
  return rowCount > 0;
}

module.exports = {
  getObservationRow,
  listObservationRows,
  insertObservation,
  updateObservationRow,
  deleteObservationRow,
};
