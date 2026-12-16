const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
const app = require('../app');
const { pool } = require('../db');
const { runMigrations } = require('../scripts/migrate');
const {
  seedFixtures,
  MARGARET_PROFILE_ID,
  TOM_PROFILE_ID,
} = require('../scripts/seedData');

const PASSWORD = process.env.SEED_PASSWORD;

let owner;
let viewer;
let outsider;

async function login(email) {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ email, password: PASSWORD });

  assert.equal(response.status, 200, `login failed for ${email}`);
  return response.body;
}

function auth(token) {
  return { Authorization: `Bearer ${token}` };
}

function postObservation(session, payload) {
  return request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(session.token))
    .send(payload);
}

function bloodPressure(overrides = {}) {
  return {
    kind: 'blood_pressure',
    measuredAt: '2026-12-13T07:30:00+01:00',
    bpSystolic: 118,
    bpDiastolic: 76,
    pulse: 68,
    clientObservationId: randomUUID(),
    ...overrides,
  };
}

function sleep(overrides = {}) {
  return {
    kind: 'sleep_quality',
    measuredAt: '2026-12-13T00:20:00+01:00',
    wakingDate: '2026-12-12',
    sleepQuality: 4,
    clientObservationId: randomUUID(),
    ...overrides,
  };
}

before(async () => {
  await runMigrations({ reset: true });
  await seedFixtures({ password: PASSWORD });

  owner = await login('owner@example.test');
  viewer = await login('viewer@example.test');
  outsider = await login('outsider@example.test');
});

after(async () => {
  await pool.end();
});

test('two readings on the same local day are kept as separate observations', async () => {
  const lateEvening = await postObservation(
    owner,
    bloodPressure({ measuredAt: '2026-12-13T22:55:00+01:00', bpSystolic: 124 })
  );
  const nextMorning = await postObservation(
    owner,
    bloodPressure({ measuredAt: '2026-12-13T07:30:00+01:00', bpSystolic: 117 })
  );

  assert.equal(lateEvening.status, 201);
  assert.equal(nextMorning.status, 201);
  assert.notEqual(lateEvening.body.observation.id, nextMorning.body.observation.id);

  // 22:55 in Lagos (UTC+1) is 21:55 UTC. The stored instant must be exact.
  assert.equal(lateEvening.body.observation.measuredAt, '2026-12-13T21:55:00.000Z');
  assert.equal(nextMorning.body.observation.measuredAt, '2026-12-13T06:30:00.000Z');

  const list = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .query({
      kind: 'blood_pressure',
      startDate: '2026-12-13T00:00:00+01:00',
      endDate: '2026-12-13T23:59:59.999+01:00',
    })
    .set(auth(owner.token));

  assert.equal(list.status, 200);
  const ids = new Set(list.body.observations.map((item) => item.id));
  assert.ok(ids.has(lateEvening.body.observation.id));
  assert.ok(ids.has(nextMorning.body.observation.id));
});

test('a late-evening reading is not shifted into the next local day', async () => {
  const lateEvening = await postObservation(
    owner,
    bloodPressure({ measuredAt: '2026-12-13T23:55:00+01:00', bpSystolic: 131 })
  );
  assert.equal(lateEvening.status, 201);
  assert.equal(lateEvening.body.observation.measuredAt, '2026-12-13T22:55:00.000Z');

  const correctDay = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .query({
      startDate: '2026-12-13T00:00:00+01:00',
      endDate: '2026-12-13T23:59:59.999+01:00',
    })
    .set(auth(owner.token));

  const wrongDay = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .query({
      startDate: '2026-12-14T00:00:00+01:00',
      endDate: '2026-12-14T23:59:59.999+01:00',
    })
    .set(auth(owner.token));

  assert.ok(
    correctDay.body.observations.some(
      (item) => item.id === lateEvening.body.observation.id
    )
  );
  assert.ok(
    !wrongDay.body.observations.some(
      (item) => item.id === lateEvening.body.observation.id
    )
  );
});

test('sleep is stored against its waking date, not the moment it is entered', async () => {
  const response = await postObservation(owner, sleep());

  assert.equal(response.status, 201);
  assert.equal(response.body.observation.kind, 'sleep_quality');
  assert.equal(response.body.observation.wakingDate, '2026-12-12');
  assert.equal(response.body.observation.sleepQuality, 4);
  assert.equal(response.body.observation.measuredAt, '2026-12-12T23:20:00.000Z');
  assert.equal(response.body.observation.bpSystolic, null);

  // 00:20 on 13 Dec in Lagos is still the night of 12 Dec. The range filter
  // must follow the waking date, not the entry instant.
  const wakingDay = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .query({
      kind: 'sleep_quality',
      startDate: '2026-12-12T00:00:00+01:00',
      endDate: '2026-12-12T23:59:59.999+01:00',
    })
    .set(auth(owner.token));
  assert.equal(wakingDay.status, 200);
  assert.ok(
    wakingDay.body.observations.some(
      (item) => item.id === response.body.observation.id
    )
  );

  const dateOnlyWakingDay = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .query({
      kind: 'sleep_quality',
      startDate: '2026-12-12',
      endDate: '2026-12-12',
    })
    .set(auth(owner.token));
  assert.ok(
    dateOnlyWakingDay.body.observations.some(
      (item) => item.id === response.body.observation.id
    )
  );

  const entryDay = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .query({
      kind: 'sleep_quality',
      startDate: '2026-12-13T00:00:00+01:00',
      endDate: '2026-12-13T23:59:59.999+01:00',
    })
    .set(auth(owner.token));
  assert.ok(
    !entryDay.body.observations.some(
      (item) => item.id === response.body.observation.id
    )
  );

  const withoutWakingDate = await postObservation(owner, {
    kind: 'sleep_quality',
    measuredAt: '2026-12-13T00:20:00+01:00',
    sleepQuality: 3,
  });
  assert.equal(withoutWakingDate.status, 400);

  const impossibleDate = await postObservation(
    owner,
    sleep({ wakingDate: '2026-02-31' })
  );
  assert.equal(impossibleDate.status, 400);

  const bpWithWakingDate = await postObservation(
    owner,
    bloodPressure({ wakingDate: '2026-12-12' })
  );
  assert.equal(bpWithWakingDate.status, 400);
});

test('glucose context is only what the user reported', async () => {
  const fasting = await postObservation(owner, {
    kind: 'glucose',
    measuredAt: '2026-12-13T06:45:00+01:00',
    glucose: 96,
    glucoseMealContext: 'fasting',
  });
  assert.equal(fasting.status, 201);
  assert.equal(fasting.body.observation.glucoseMealContext, 'fasting');

  const hasEaten = await postObservation(owner, {
    kind: 'glucose',
    measuredAt: '2026-12-13T13:10:00+01:00',
    glucose: 141,
    glucoseMealContext: 'has_eaten',
  });
  assert.equal(hasEaten.status, 201);
  assert.equal(hasEaten.body.observation.glucoseMealContext, 'has_eaten');

  const unknown = await postObservation(owner, {
    kind: 'glucose',
    measuredAt: '2026-12-13T18:05:00+01:00',
    glucose: 118,
  });
  assert.equal(unknown.status, 201);
  assert.equal(unknown.body.observation.glucoseMealContext, null);

  const inferred = await postObservation(owner, {
    kind: 'glucose',
    measuredAt: '2026-12-13T18:06:00+01:00',
    glucose: 118,
    glucoseMealContext: 'bedtime',
  });
  assert.equal(inferred.status, 400);
});

test('a saved reading can be corrected without duplicating or reattributing it', async () => {
  const created = await postObservation(
    owner,
    bloodPressure({ measuredAt: '2026-12-13T08:00:00+01:00', bpSystolic: 120 })
  );
  assert.equal(created.status, 201);

  const before = await request(app)
    .get(
      `/api/profiles/${MARGARET_PROFILE_ID}/observations/${created.body.observation.id}`
    )
    .set(auth(owner.token));
  assert.equal(before.status, 200);

  const corrected = await request(app)
    .put(
      `/api/profiles/${MARGARET_PROFILE_ID}/observations/${created.body.observation.id}`
    )
    .set(auth(owner.token))
    .send(
      bloodPressure({
        measuredAt: '2026-12-13T07:15:00+01:00',
        bpSystolic: 116,
        bpDiastolic: 73,
        pulse: 64,
      })
    );

  assert.equal(corrected.status, 200);
  assert.equal(corrected.body.observation.id, created.body.observation.id);
  assert.equal(corrected.body.observation.bpSystolic, 116);
  assert.equal(corrected.body.observation.measuredAt, '2026-12-13T06:15:00.000Z');
  assert.equal(
    corrected.body.observation.authorAccountId,
    created.body.observation.authorAccountId
  );

  const after = await request(app)
    .get(
      `/api/profiles/${MARGARET_PROFILE_ID}/observations/${created.body.observation.id}`
    )
    .set(auth(owner.token));
  assert.equal(after.status, 200);
  assert.equal(after.body.observation.bpSystolic, 116);

  const { rows } = await pool.query(
    'SELECT count(*)::int AS total FROM observations WHERE id = $1',
    [created.body.observation.id]
  );
  assert.equal(rows[0].total, 1);
});

test('a guarded correction rejects a stale version instead of overwriting a newer edit', async () => {
  const created = await postObservation(
    owner,
    bloodPressure({ measuredAt: '2026-12-13T08:30:00+01:00', bpSystolic: 120 })
  );
  assert.equal(created.status, 201);
  assert.equal(created.body.observation.version, 1);

  const updateUrl = `/api/profiles/${MARGARET_PROFILE_ID}/observations/${created.body.observation.id}`;
  const first = await request(app)
    .put(updateUrl)
    .query({ expectedVersion: 1 })
    .set(auth(owner.token))
    .send(bloodPressure({ bpSystolic: 128, bpDiastolic: 78 }));
  assert.equal(first.status, 200);
  assert.equal(first.body.observation.version, 2);
  assert.equal(first.body.observation.bpSystolic, 128);
  assert.equal(
    first.body.observation.authorAccountId,
    created.body.observation.authorAccountId
  );

  const stale = await request(app)
    .put(updateUrl)
    .query({ expectedVersion: 1 })
    .set(auth(owner.token))
    .send(bloodPressure({ bpSystolic: 170, bpDiastolic: 105 }));
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'observation_conflict');

  const afterStale = await request(app)
    .get(updateUrl)
    .set(auth(owner.token));
  assert.equal(afterStale.status, 200);
  assert.equal(afterStale.body.observation.bpSystolic, 128);
  assert.equal(afterStale.body.observation.version, 2);
  assert.equal(
    afterStale.body.observation.authorAccountId,
    created.body.observation.authorAccountId
  );

  const invalidVersion = await request(app)
    .put(updateUrl)
    .query({ expectedVersion: 'not-a-number' })
    .set(auth(owner.token))
    .send(bloodPressure({ bpSystolic: 130, bpDiastolic: 80 }));
  assert.equal(invalidVersion.status, 400);
  assert.equal(invalidVersion.body.code, 'invalid_version');

  // A member of another patient cannot update through their own profile even
  // with a valid version, and the original row stays unchanged.
  const crossProfile = await request(app)
    .put(
      `/api/profiles/${TOM_PROFILE_ID}/observations/${created.body.observation.id}`
    )
    .query({ expectedVersion: 2 })
    .set(auth(owner.token))
    .send(bloodPressure({ bpSystolic: 180, bpDiastolic: 110 }));
  assert.equal(crossProfile.status, 404);

  const unchanged = await request(app)
    .get(updateUrl)
    .set(auth(owner.token));
  assert.equal(unchanged.body.observation.bpSystolic, 128);
  assert.equal(unchanged.body.observation.version, 2);

  // The row still has exactly one stored entry with the original author.
  const { rows } = await pool.query(
    'SELECT count(*)::int AS total, min(author_account_id::text) AS author FROM observations WHERE id = $1',
    [created.body.observation.id]
  );
  assert.equal(rows[0].total, 1);
  assert.equal(rows[0].author, created.body.observation.authorAccountId);
});

test('a sleep correction moves the waking date and keeps the author', async () => {
  const created = await postObservation(owner, sleep({ wakingDate: '2026-12-11' }));
  assert.equal(created.status, 201);

  const corrected = await request(app)
    .put(
      `/api/profiles/${MARGARET_PROFILE_ID}/observations/${created.body.observation.id}`
    )
    .set(auth(owner.token))
    .send(sleep({ wakingDate: '2026-12-12', sleepQuality: 2 }));

  assert.equal(corrected.status, 200);
  assert.equal(corrected.body.observation.wakingDate, '2026-12-12');
  assert.equal(corrected.body.observation.sleepQuality, 2);
  assert.equal(
    corrected.body.observation.authorAccountId,
    created.body.observation.authorAccountId
  );
});

test('retrying the same queued write stores it exactly once', async () => {
  const clientObservationId = randomUUID();
  const payload = bloodPressure({ clientObservationId, bpSystolic: 128 });

  const first = await postObservation(owner, payload);
  const retry = await postObservation(owner, payload);

  assert.equal(first.status, 201);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.observation.id, first.body.observation.id);
  assert.equal(retry.body.observation.bpSystolic, 128);
  assert.equal(retry.body.observation.version, 1);

  const { rows } = await pool.query(
    `SELECT count(*)::int AS total
     FROM observations
     WHERE profile_id = $1 AND client_observation_id = $2`,
    [MARGARET_PROFILE_ID, clientObservationId]
  );
  assert.equal(rows[0].total, 1);
});

test('single readings are visible to members and hidden from non-members', async () => {
  const created = await postObservation(owner, bloodPressure());
  assert.equal(created.status, 201);
  const readingId = created.body.observation.id;

  const asViewer = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations/${readingId}`)
    .set(auth(viewer.token));
  assert.equal(asViewer.status, 200);
  assert.equal(asViewer.body.observation.id, readingId);

  const asOutsider = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations/${readingId}`)
    .set(auth(outsider.token));
  assert.equal(asOutsider.status, 404);
  assert.equal(asOutsider.body.code, 'profile_not_found');

  const otherProfile = await request(app)
    .get(`/api/profiles/${TOM_PROFILE_ID}/observations/${readingId}`)
    .set(auth(owner.token));
  assert.equal(otherProfile.status, 404);

  const anonymous = await request(app).get(
    `/api/profiles/${MARGARET_PROFILE_ID}/observations/${readingId}`
  );
  assert.equal(anonymous.status, 401);

  const unknown = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations/${randomUUID()}`)
    .set(auth(owner.token));
  assert.equal(unknown.status, 404);
});
