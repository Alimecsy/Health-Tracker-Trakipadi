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
         o.updated_at,
         to_char(o.measured_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS measured_at_cursor,
         to_char(o.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor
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

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Postgres stores microseconds, while a JavaScript Date only keeps
// milliseconds. Cursors therefore carry the exact UTC timestamp strings so a
// page boundary inside a tie group can never skip rows.
const CURSOR_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{1,6}Z$/;

const DEFAULT_PAGE_LIMIT = 500;
const MAX_PAGE_LIMIT = 500;

function encodeCursor(row) {
  return Buffer.from(
    JSON.stringify({
      v: 1,
      measuredAt: row.measured_at_cursor,
      createdAt: row.created_at_cursor,
      id: row.id,
    })
  ).toString('base64url');
}

function decodeCursor(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8')
    );
    if (
      !parsed ||
      parsed.v !== 1 ||
      typeof parsed.measuredAt !== 'string' ||
      typeof parsed.createdAt !== 'string' ||
      typeof parsed.id !== 'string' ||
      !CURSOR_TIMESTAMP_PATTERN.test(parsed.measuredAt) ||
      !CURSOR_TIMESTAMP_PATTERN.test(parsed.createdAt) ||
      !UUID_PATTERN.test(parsed.id)
    ) {
      return null;
    }

    if (
      Number.isNaN(new Date(parsed.measuredAt).getTime()) ||
      Number.isNaN(new Date(parsed.createdAt).getTime())
    ) {
      return null;
    }

    return {
      measuredAt: parsed.measuredAt,
      createdAt: parsed.createdAt,
      id: parsed.id,
    };
  } catch {
    return null;
  }
}

function observationFilters(profileId, { start = null, end = null, kind = null, cursor = null }) {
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
  if (cursor) {
    params.push(cursor.measuredAt, cursor.createdAt, cursor.id);
    const measured = `$${params.length - 2}`;
    const created = `$${params.length - 1}`;
    const id = `$${params.length}`;
    conditions.push(
      `(o.measured_at, o.created_at, o.id) < (${measured}::timestamptz, ${created}::timestamptz, ${id}::uuid)`
    );
  }

  return { conditions, params };
}

/**
 * One page of observations in a stable newest-first order. The tuple
 * (measured_at, created_at, id) is the cursor key, so rows sharing a timestamp
 * still page deterministically without duplicates or gaps.
 */
async function listObservationRowsPage(
  profileId,
  { start = null, end = null, kind = null, limit = DEFAULT_PAGE_LIMIT, cursor = null } = {}
) {
  const { conditions, params } = observationFilters(profileId, {
    start,
    end,
    kind,
    cursor,
  });

  params.push(limit + 1);
  const { rows } = await query(
    `${OBSERVATION_SELECT}
     WHERE ${conditions.join(' AND ')}
     ORDER BY o.measured_at DESC, o.created_at DESC, o.id DESC
     LIMIT $${params.length}`,
    params
  );

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];

  return {
    observations: pageRows.map(observationFromRow),
    hasMore,
    nextCursor: hasMore && last ? encodeCursor(last) : null,
  };
}

/** Follow the cursor to the end so summaries and reports are never truncated. */
async function listAllObservationRows(profileId, filters = {}) {
  const observations = [];
  let cursor = null;

  for (let pageNumber = 0; pageNumber < 10_000; pageNumber += 1) {
    const page = await listObservationRowsPage(profileId, {
      ...filters,
      limit: MAX_PAGE_LIMIT,
      cursor,
    });
    observations.push(...page.observations);

    if (!page.hasMore) return observations;
    if (!page.nextCursor) {
      throw new Error('Observation pagination did not return a next cursor');
    }
    cursor = decodeCursor(page.nextCursor);
    if (!cursor) {
      throw new Error('Observation pagination returned an invalid next cursor');
    }
  }

  throw new Error('Observation pagination did not finish');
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
  DEFAULT_PAGE_LIMIT,
  MAX_PAGE_LIMIT,
  decodeCursor,
  getObservationRow,
  listObservationRowsPage,
  listAllObservationRows,
  insertObservation,
  updateObservationRow,
  deleteObservationRow,
};
