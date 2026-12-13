const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
const { Client } = require('pg');
const app = require('../app');
const config = require('../config');
const { pool } = require('../db');
const { runMigrations } = require('../scripts/migrate');
const { seedFixtures, MARGARET_PROFILE_ID, TOM_PROFILE_ID } = require('../scripts/seedData');
const { hashToken } = require('../lib/auth');

const PASSWORD = process.env.SEED_PASSWORD;

let owner;
let viewer;
let recorder;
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

function bloodPressure(overrides = {}) {
  return {
    kind: 'blood_pressure',
    measuredAt: new Date().toISOString(),
    bpSystolic: 121,
    bpDiastolic: 79,
    pulse: 70,
    clientObservationId: randomUUID(),
    ...overrides,
  };
}

before(async () => {
  await runMigrations({ reset: true });
  await seedFixtures({ password: PASSWORD });

  owner = await login('owner@example.test');
  viewer = await login('viewer@example.test');
  recorder = await login('recorder@example.test');
  outsider = await login('outsider@example.test');
});

after(async () => {
  await pool.end();
});

test('a seeded pilot account can sign in and see its profile role', () => {
  assert.ok(owner.token);
  assert.equal(owner.user.email, 'owner@example.test');

  const margaret = owner.profiles.find((profile) => profile.id === MARGARET_PROFILE_ID);
  assert.equal(margaret.role, 'owner');

  const viewerRole = viewer.profiles.find((profile) => profile.id === MARGARET_PROFILE_ID);
  assert.equal(viewerRole.role, 'viewer');
});

test('a wrong password is rejected', async () => {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ email: 'owner@example.test', password: 'not-the-password' });

  assert.equal(response.status, 401);
  assert.equal(response.body.code, 'invalid_credentials');
});

test('a reading is stored in Postgres, not process memory', async () => {
  const response = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(owner.token))
    .send(bloodPressure());

  assert.equal(response.status, 201);
  assert.equal(response.body.observation.authorAccountId, owner.user.id);
  assert.equal(response.body.observation.profileId, MARGARET_PROFILE_ID);

  const client = new Client({ connectionString: config.databaseUrl });
  await client.connect();
  try {
    const { rows } = await client.query(
      `SELECT author_account_id, profile_id, bp_systolic_mmhg
       FROM observations
       WHERE id = $1`,
      [response.body.observation.id]
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].profile_id, MARGARET_PROFILE_ID);
    assert.equal(rows[0].author_account_id, owner.user.id);
    assert.equal(rows[0].bp_systolic_mmhg, 121);
  } finally {
    await client.end();
  }
});

test('repeated measurements are separate rows and missing values stay null', async () => {
  const measuredAt = new Date().toISOString();

  const first = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(owner.token))
    .send(bloodPressure({ measuredAt, clientObservationId: randomUUID() }));

  const second = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(owner.token))
    .send(bloodPressure({ measuredAt, clientObservationId: randomUUID() }));

  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.notEqual(first.body.observation.id, second.body.observation.id);

  const glucose = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(owner.token))
    .send({
      kind: 'glucose',
      measuredAt,
      glucose: 96,
      clientObservationId: randomUUID(),
    });

  assert.equal(glucose.status, 201);
  assert.equal(glucose.body.observation.bpSystolic, null);
  assert.equal(glucose.body.observation.glucoseMealContext, null);
  assert.equal(glucose.body.observation.temperatureCelsius, null);
});

test('two accounts cannot see each other’s profiles', async () => {
  const own = await request(app)
    .get(`/api/profiles/${TOM_PROFILE_ID}/observations`)
    .set(auth(outsider.token));
  assert.equal(own.status, 200);

  const forbidden = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(outsider.token));
  assert.equal(forbidden.status, 404);

  const reverse = await request(app)
    .get(`/api/profiles/${TOM_PROFILE_ID}/observations`)
    .set(auth(owner.token));
  assert.equal(reverse.status, 404);
});

test('requests without a session are rejected', async () => {
  const response = await request(app).get(
    `/api/profiles/${MARGARET_PROFILE_ID}/observations`
  );
  assert.equal(response.status, 401);
});

test('viewers read but cannot add, invite, or manage members', async () => {
  const read = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(viewer.token));
  assert.equal(read.status, 200);

  const write = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(viewer.token))
    .send(bloodPressure());
  assert.equal(write.status, 403);
  assert.equal(write.body.code, 'read_only');

  const invite = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/members/invitations`)
    .set(auth(viewer.token))
    .send({ email: 'someone@example.test' });
  assert.equal(invite.status, 403);
  assert.equal(invite.body.code, 'owner_only');

  const members = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/members`)
    .set(auth(viewer.token));
  assert.equal(members.status, 403);
});

test('recorders add readings and correct their own entries only', async () => {
  const ownerReading = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(owner.token))
    .send(bloodPressure());

  const ownReading = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(recorder.token))
    .send(bloodPressure());
  assert.equal(ownReading.status, 201);
  assert.equal(ownReading.body.observation.authorAccountId, recorder.user.id);

  const editOwner = await request(app)
    .put(`/api/profiles/${MARGARET_PROFILE_ID}/observations/${ownerReading.body.observation.id}`)
    .set(auth(recorder.token))
    .send(bloodPressure({ bpSystolic: 130 }));
  assert.equal(editOwner.status, 403);

  const editOwn = await request(app)
    .put(`/api/profiles/${MARGARET_PROFILE_ID}/observations/${ownReading.body.observation.id}`)
    .set(auth(recorder.token))
    .send(bloodPressure({ bpSystolic: 119 }));
  assert.equal(editOwn.status, 200);
  assert.equal(editOwn.body.observation.bpSystolic, 119);
  assert.equal(editOwn.body.observation.authorAccountId, recorder.user.id);

  const ownerEdit = await request(app)
    .put(`/api/profiles/${MARGARET_PROFILE_ID}/observations/${ownReading.body.observation.id}`)
    .set(auth(owner.token))
    .send(bloodPressure({ bpSystolic: 120 }));
  assert.equal(ownerEdit.status, 200);
  assert.equal(ownerEdit.body.observation.bpSystolic, 120);
});

test('an owner invites a viewer, who joins without a personal profile', async () => {
  const invitation = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/members/invitations`)
    .set(auth(owner.token))
    .send({ email: 'outsider@example.test', role: 'viewer' });

  assert.equal(invitation.status, 201);
  assert.ok(invitation.body.token);

  const duplicate = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/members/invitations`)
    .set(auth(owner.token))
    .send({ email: 'outsider@example.test', role: 'viewer' });
  assert.equal(duplicate.status, 409);

  const accepted = await request(app)
    .post('/api/invitations/accept')
    .set(auth(outsider.token))
    .send({ token: invitation.body.token });

  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.profile.role, 'viewer');

  const read = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(outsider.token));
  assert.equal(read.status, 200);

  const reused = await request(app)
    .post('/api/invitations/accept')
    .set(auth(outsider.token))
    .send({ token: invitation.body.token });
  assert.equal(reused.status, 409);
  assert.equal(reused.body.code, 'invitation_used');
});

test('an invitation is bound to the invited email address', async () => {
  const invitation = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/members/invitations`)
    .set(auth(owner.token))
    .send({ email: 'stranger@example.test', role: 'viewer' });

  const wrongAccount = await request(app)
    .post('/api/invitations/accept')
    .set(auth(recorder.token))
    .send({ token: invitation.body.token });

  assert.equal(wrongAccount.status, 403);
  assert.equal(wrongAccount.body.code, 'invitation_email_mismatch');
});

test('an expired invitation cannot be accepted', async () => {
  const token = 'expired-invitation-token-for-tests';

  await pool.query(
    `INSERT INTO profile_invitations
       (profile_id, email, role, token_hash, invited_by_account_id, created_at, expires_at)
     VALUES ($1, 'outsider@example.test', 'viewer', $2, $3,
             now() - interval '10 days', now() - interval '1 day')`,
    [MARGARET_PROFILE_ID, hashToken(token), owner.user.id]
  );

  const response = await request(app)
    .post('/api/invitations/accept')
    .set(auth(outsider.token))
    .send({ token });

  assert.equal(response.status, 410);
  assert.equal(response.body.code, 'invitation_expired');
});

test('owners change roles, and revocation blocks the same session immediately', async () => {
  const promote = await request(app)
    .patch(`/api/profiles/${MARGARET_PROFILE_ID}/members/${outsider.user.id}`)
    .set(auth(owner.token))
    .send({ role: 'recorder' });
  assert.equal(promote.status, 200);
  assert.equal(promote.body.member.role, 'recorder');

  const write = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(outsider.token))
    .send(bloodPressure());
  assert.equal(write.status, 201);

  const revoked = await request(app)
    .delete(`/api/profiles/${MARGARET_PROFILE_ID}/members/${outsider.user.id}`)
    .set(auth(owner.token));
  assert.equal(revoked.status, 204);

  // The outsider’s token is still a valid login session, but its membership is gone.
  const afterRevocation = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(outsider.token));
  assert.equal(afterRevocation.status, 404);

  const ownProfileStillWorks = await request(app)
    .get(`/api/profiles/${TOM_PROFILE_ID}/observations`)
    .set(auth(outsider.token));
  assert.equal(ownProfileStillWorks.status, 200);
});

test('the owner cannot remove themselves or change their own role', async () => {
  const remove = await request(app)
    .delete(`/api/profiles/${MARGARET_PROFILE_ID}/members/${owner.user.id}`)
    .set(auth(owner.token));
  assert.equal(remove.status, 400);

  const demote = await request(app)
    .patch(`/api/profiles/${MARGARET_PROFILE_ID}/members/${owner.user.id}`)
    .set(auth(owner.token))
    .send({ role: 'viewer' });
  assert.equal(demote.status, 400);
});

test('invalid readings are rejected on the server', async () => {
  const inverted = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(owner.token))
    .send(bloodPressure({ bpSystolic: 70, bpDiastolic: 90 }));
  assert.equal(inverted.status, 400);

  const mixedKinds = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(owner.token))
    .send(bloodPressure({ glucose: 96 }));
  assert.equal(mixedKinds.status, 400);

  const badSleep = await request(app)
    .post(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(owner.token))
    .send({ kind: 'sleep_quality', measuredAt: new Date().toISOString(), sleepQuality: 9 });
  assert.equal(badSleep.status, 400);
});

test('logout revokes the session', async () => {
  const session = await login('viewer@example.test');

  const logout = await request(app)
    .post('/api/auth/logout')
    .set(auth(session.token));
  assert.equal(logout.status, 200);

  const after = await request(app).get('/api/auth/me').set(auth(session.token));
  assert.equal(after.status, 401);
});

test('a clean database can be rebuilt and seeded repeatedly', async () => {
  await runMigrations({ reset: true });
  const result = await seedFixtures({ password: PASSWORD });
  await seedFixtures({ password: PASSWORD });

  assert.deepEqual(result.accounts.sort(), [
    'outsider@example.test',
    'owner@example.test',
    'recorder@example.test',
    'viewer@example.test',
  ]);

  const freshOwner = await login('owner@example.test');
  const readings = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(freshOwner.token));

  assert.equal(readings.status, 200);
  assert.equal(readings.body.observations.length, result.observationCount);

  const { rows } = await pool.query('SELECT count(*)::int AS total FROM accounts');
  assert.equal(rows[0].total, 4);
});
