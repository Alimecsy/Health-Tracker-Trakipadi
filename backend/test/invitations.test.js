const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const request = require('supertest');
const app = require('../app');
const { pool } = require('../db');
const { runMigrations } = require('../scripts/migrate');
const { seedFixtures, MARGARET_PROFILE_ID, TOM_PROFILE_ID } = require('../scripts/seedData');
const { hashToken } = require('../lib/auth');
const { provisionInvitedAccount } = require('../lib/provisioning');

const PASSWORD = process.env.SEED_PASSWORD;
const PROVISIONED_PASSWORD = 'provisioned-test-password';

let owner;
let viewer;
let recorder;
let outsider;

async function login(email, password = PASSWORD) {
  const response = await request(app)
    .post('/api/auth/login')
    .send({ email, password });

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

async function createProfile(displayName) {
  const response = await request(app)
    .post('/api/profiles')
    .set(auth(owner.token))
    .send({ displayName });

  assert.equal(response.status, 201);
  return response.body.profile;
}

async function invite(profileId, email, role = 'viewer') {
  const response = await request(app)
    .post(`/api/profiles/${profileId}/members/invitations`)
    .set(auth(owner.token))
    .send({ email, role });

  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body;
}

function accept(token, session) {
  return request(app)
    .post('/api/invitations/accept')
    .set(auth(session.token))
    .send({ token });
}

function changeRole(profileId, accountId, role) {
  return request(app)
    .patch(`/api/profiles/${profileId}/members/${accountId}`)
    .set(auth(owner.token))
    .send({ role });
}

function removeMember(profileId, accountId) {
  return request(app)
    .delete(`/api/profiles/${profileId}/members/${accountId}`)
    .set(auth(owner.token));
}

async function profilesFor(session) {
  const response = await request(app).get('/api/auth/me').set(auth(session.token));
  assert.equal(response.status, 200);
  return response.body.profiles;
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

test('an owner invites two viewers and a recorder to one profile', async () => {
  const profile = await createProfile('Household Example');

  const viewerInvitation = await invite(profile.id, 'viewer@example.test', 'viewer');
  const outsiderInvitation = await invite(profile.id, 'outsider@example.test', 'viewer');
  const recorderInvitation = await invite(profile.id, 'recorder@example.test', 'recorder');

  const viewerJoined = await accept(viewerInvitation.token, viewer);
  const outsiderJoined = await accept(outsiderInvitation.token, outsider);
  const recorderJoined = await accept(recorderInvitation.token, recorder);

  assert.equal(viewerJoined.status, 200);
  assert.equal(viewerJoined.body.profile.role, 'viewer');
  assert.equal(outsiderJoined.status, 200);
  assert.equal(recorderJoined.status, 200);
  assert.equal(recorderJoined.body.profile.role, 'recorder');

  // Membership persists after acceptance and survives a fresh session read.
  const viewerProfiles = await profilesFor(viewer);
  assert.ok(
    viewerProfiles.some(
      (item) => item.id === profile.id && item.role === 'viewer'
    )
  );
  assert.equal(
    viewerProfiles.filter((item) => item.role === 'owner').length,
    0,
    'a viewer can join without creating a personal profile'
  );

  const outsiderProfiles = await profilesFor(outsider);
  assert.ok(outsiderProfiles.some((item) => item.id === TOM_PROFILE_ID && item.role === 'owner'));
  assert.ok(outsiderProfiles.some((item) => item.id === profile.id && item.role === 'viewer'));

  const viewerRead = await request(app)
    .get(`/api/profiles/${profile.id}/observations`)
    .set(auth(viewer.token));
  assert.equal(viewerRead.status, 200);

  const viewerWrite = await request(app)
    .post(`/api/profiles/${profile.id}/observations`)
    .set(auth(viewer.token))
    .send(bloodPressure());
  assert.equal(viewerWrite.status, 403);
  assert.equal(viewerWrite.body.code, 'read_only');

  const recorderWrite = await request(app)
    .post(`/api/profiles/${profile.id}/observations`)
    .set(auth(recorder.token))
    .send(bloodPressure({ bpSystolic: 128 }));
  assert.equal(recorderWrite.status, 201);
  assert.equal(recorderWrite.body.observation.profileId, profile.id);
  assert.equal(recorderWrite.body.observation.authorAccountId, recorder.user.id);
  assert.equal(recorderWrite.body.observation.authorName, 'Chidi Recorder');

  const members = await request(app)
    .get(`/api/profiles/${profile.id}/members`)
    .set(auth(owner.token));
  assert.equal(members.status, 200);

  const roles = Object.fromEntries(
    members.body.members.map((member) => [member.email, member.role])
  );
  assert.equal(roles['owner@example.test'], 'owner');
  assert.equal(roles['viewer@example.test'], 'viewer');
  assert.equal(roles['outsider@example.test'], 'viewer');
  assert.equal(roles['recorder@example.test'], 'recorder');
});

test('an operator can provision a previously unknown invitee who joins as Viewer only', async () => {
  const email = 'new.carer@example.test';
  const profile = await createProfile('New Invitee Example');
  const invitation = await invite(profile.id, email, 'viewer');

  // The owner-shared code alone is not enough, and provisioning requires the
  // operator's explicit confirmation that the recipient owns the inbox.
  await assert.rejects(
    provisionInvitedAccount({
      email,
      name: 'New Carer',
      password: PROVISIONED_PASSWORD,
      operatorVerifiedEmail: false,
    }),
    /independently verify/
  );

  await assert.rejects(
    provisionInvitedAccount({
      email: 'not.invited@example.test',
      name: 'Uninvited Person',
      password: PROVISIONED_PASSWORD,
      operatorVerifiedEmail: true,
    }),
    /outstanding invitation/
  );

  const uninvited = await pool.query(
    'SELECT 1 FROM accounts WHERE email = $1',
    ['not.invited@example.test']
  );
  assert.equal(uninvited.rowCount, 0, 'no account is created without an invitation');

  const provisioned = await provisionInvitedAccount({
    email,
    name: 'New Carer',
    password: PROVISIONED_PASSWORD,
    operatorVerifiedEmail: true,
  });

  assert.equal(provisioned.account.email, email);
  assert.equal(provisioned.invitationCount, 1);

  // The new identity exists but starts with no patient profile of its own.
  const session = await login(email, PROVISIONED_PASSWORD);
  assert.deepEqual(await profilesFor(session), []);

  const joined = await accept(invitation.token, session);
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  assert.equal(joined.body.profile.id, profile.id);
  assert.equal(joined.body.profile.role, 'viewer');

  // After acceptance the invited profile is the account's only membership.
  const profiles = await profilesFor(session);
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].id, profile.id);
  assert.equal(profiles[0].role, 'viewer');
});

test('a viewer with a private profile keeps both memberships separate', async () => {
  const profile = await createProfile('Shared Care Example');
  const invitation = await invite(profile.id, 'outsider@example.test', 'viewer');
  const joined = await accept(invitation.token, outsider);
  assert.equal(joined.status, 200);

  const outsiderProfiles = await profilesFor(outsider);
  assert.ok(outsiderProfiles.some((item) => item.id === TOM_PROFILE_ID && item.role === 'owner'));
  assert.ok(outsiderProfiles.some((item) => item.id === profile.id && item.role === 'viewer'));

  // The owner of the shared profile cannot see the viewer's private profile.
  const ownerCannotSeePrivate = await request(app)
    .get(`/api/profiles/${TOM_PROFILE_ID}/observations`)
    .set(auth(owner.token));
  assert.equal(ownerCannotSeePrivate.status, 404);
  assert.equal(ownerCannotSeePrivate.body.code, 'profile_not_found');

  const privateReading = await request(app)
    .post(`/api/profiles/${TOM_PROFILE_ID}/observations`)
    .set(auth(outsider.token))
    .send(bloodPressure({ bpSystolic: 118 }));
  assert.equal(privateReading.status, 201);

  const sharedReading = await request(app)
    .post(`/api/profiles/${profile.id}/observations`)
    .set(auth(owner.token))
    .send(bloodPressure({ bpSystolic: 142 }));
  assert.equal(sharedReading.status, 201);

  const privateList = await request(app)
    .get(`/api/profiles/${TOM_PROFILE_ID}/observations`)
    .set(auth(outsider.token));
  const sharedList = await request(app)
    .get(`/api/profiles/${profile.id}/observations`)
    .set(auth(outsider.token));

  assert.equal(privateList.status, 200);
  assert.equal(sharedList.status, 200);
  assert.ok(
    privateList.body.observations.every(
      (observation) => observation.profileId === TOM_PROFILE_ID
    )
  );
  assert.ok(
    sharedList.body.observations.every(
      (observation) => observation.profileId === profile.id
    )
  );
  assert.ok(
    !sharedList.body.observations.some(
      (observation) => observation.id === privateReading.body.observation.id
    )
  );
  assert.ok(
    !privateList.body.observations.some(
      (observation) => observation.id === sharedReading.body.observation.id
    )
  );
});

test('invitations can be cancelled and used codes are refused', async () => {
  const profile = await createProfile('Cancellation Example');
  const first = await invite(profile.id, 'viewer@example.test', 'viewer');

  const listed = await request(app)
    .get(`/api/profiles/${profile.id}/members/invitations`)
    .set(auth(owner.token));
  assert.equal(listed.status, 200);
  assert.ok(listed.body.invitations.some((invitation) => invitation.id === first.invitation.id));

  const cancelled = await request(app)
    .delete(`/api/profiles/${profile.id}/members/invitations/${first.invitation.id}`)
    .set(auth(owner.token));
  assert.equal(cancelled.status, 204);

  const afterCancel = await accept(first.token, viewer);
  assert.equal(afterCancel.status, 404);
  assert.equal(afterCancel.body.code, 'invitation_not_found');

  const cancelledAgain = await request(app)
    .delete(`/api/profiles/${profile.id}/members/invitations/${first.invitation.id}`)
    .set(auth(owner.token));
  assert.equal(cancelledAgain.status, 404);

  const listedAgain = await request(app)
    .get(`/api/profiles/${profile.id}/members/invitations`)
    .set(auth(owner.token));
  assert.equal(listedAgain.body.invitations.length, 0);

  const second = await invite(profile.id, 'viewer@example.test', 'viewer');
  assert.notEqual(second.token, first.token);

  const joined = await accept(second.token, viewer);
  assert.equal(joined.status, 200);

  const reused = await accept(second.token, viewer);
  assert.equal(reused.status, 409);
  assert.equal(reused.body.code, 'invitation_used');
});

test('forwarded, expired and revoked invitations are refused', async () => {
  const profile = await createProfile('Refusal Example');
  const forwarded = await invite(profile.id, 'outsider@example.test', 'viewer');

  const wrongAccount = await accept(forwarded.token, viewer);
  assert.equal(wrongAccount.status, 403);
  assert.equal(wrongAccount.body.code, 'invitation_email_mismatch');

  const expiredToken = 'expired-invitation-token-for-role-tests';
  await pool.query(
    `INSERT INTO profile_invitations
       (profile_id, email, role, token_hash, invited_by_account_id, created_at, expires_at)
     VALUES ($1, 'viewer@example.test', 'viewer', $2, $3,
             now() - interval '10 days', now() - interval '1 day')`,
    [profile.id, hashToken(expiredToken), owner.user.id]
  );

  const expired = await accept(expiredToken, viewer);
  assert.equal(expired.status, 410);
  assert.equal(expired.body.code, 'invitation_expired');

  const outstanding = await request(app)
    .get(`/api/profiles/${profile.id}/members/invitations`)
    .set(auth(owner.token));
  assert.ok(
    !outstanding.body.invitations.some(
      (invitation) => invitation.email === 'viewer@example.test'
    ),
    'expired invitations are not listed as outstanding'
  );

  const revokedInvitation = await invite(profile.id, 'recorder@example.test', 'recorder');
  const revoked = await request(app)
    .delete(
      `/api/profiles/${profile.id}/members/invitations/${revokedInvitation.invitation.id}`
    )
    .set(auth(owner.token));
  assert.equal(revoked.status, 204);

  const afterRevocation = await accept(revokedInvitation.token, recorder);
  assert.equal(afterRevocation.status, 404);
  assert.equal(afterRevocation.body.code, 'invitation_not_found');
});

test('an expired invitation can be replaced without a dead end', async () => {
  const profile = await createProfile('Expired Replacement Example');
  const original = await invite(profile.id, 'viewer@example.test', 'viewer');

  await pool.query(
    `UPDATE profile_invitations
     SET created_at = now() - interval '10 days',
         expires_at = now() - interval '1 day'
     WHERE id = $1`,
    [original.invitation.id]
  );

  const replacement = await request(app)
    .post(`/api/profiles/${profile.id}/members/invitations`)
    .set(auth(owner.token))
    .send({ email: 'viewer@example.test', role: 'viewer' });

  assert.equal(replacement.status, 201, JSON.stringify(replacement.body));
  assert.notEqual(replacement.body.token, original.token);

  // Replacing an expired code must not make the old code usable again.
  const oldCode = await accept(original.token, viewer);
  assert.equal(oldCode.status, 404);
  assert.equal(oldCode.body.code, 'invitation_not_found');

  const joined = await accept(replacement.body.token, viewer);
  assert.equal(joined.status, 200);
  assert.equal(joined.body.profile.role, 'viewer');
});

test('duplicate invitations and existing members are refused', async () => {
  const profile = await createProfile('Duplicate Example');
  const first = await invite(profile.id, 'viewer@example.test', 'viewer');

  const duplicate = await request(app)
    .post(`/api/profiles/${profile.id}/members/invitations`)
    .set(auth(owner.token))
    .send({ email: 'viewer@example.test', role: 'viewer' });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.code, 'invitation_exists');

  const selfInvite = await request(app)
    .post(`/api/profiles/${profile.id}/members/invitations`)
    .set(auth(owner.token))
    .send({ email: 'owner@example.test', role: 'viewer' });
  assert.equal(selfInvite.status, 409);
  assert.equal(selfInvite.body.code, 'already_member');

  const joined = await accept(first.token, viewer);
  assert.equal(joined.status, 200);

  const inviteExistingMember = await request(app)
    .post(`/api/profiles/${profile.id}/members/invitations`)
    .set(auth(owner.token))
    .send({ email: 'viewer@example.test', role: 'recorder' });
  assert.equal(inviteExistingMember.status, 409);
  assert.equal(inviteExistingMember.body.code, 'already_member');
});

test('downgrade, promotion and removal apply to an existing session', async () => {
  const profile = await createProfile('Role Change Example');
  const invitation = await invite(profile.id, 'recorder@example.test', 'recorder');
  const joined = await accept(invitation.token, recorder);
  assert.equal(joined.status, 200);

  const beforeDowngrade = await request(app)
    .post(`/api/profiles/${profile.id}/observations`)
    .set(auth(recorder.token))
    .send(bloodPressure());
  assert.equal(beforeDowngrade.status, 201);

  const downgraded = await changeRole(profile.id, recorder.user.id, 'viewer');
  assert.equal(downgraded.status, 200);
  assert.equal(downgraded.body.member.role, 'viewer');

  const blockedWrite = await request(app)
    .post(`/api/profiles/${profile.id}/observations`)
    .set(auth(recorder.token))
    .send(bloodPressure());
  assert.equal(blockedWrite.status, 403);
  assert.equal(blockedWrite.body.code, 'read_only');

  const stillReads = await request(app)
    .get(`/api/profiles/${profile.id}/observations`)
    .set(auth(recorder.token));
  assert.equal(stillReads.status, 200);

  const promoted = await changeRole(profile.id, recorder.user.id, 'recorder');
  assert.equal(promoted.status, 200);
  assert.equal(promoted.body.member.role, 'recorder');

  const allowedWrite = await request(app)
    .post(`/api/profiles/${profile.id}/observations`)
    .set(auth(recorder.token))
    .send(bloodPressure());
  assert.equal(allowedWrite.status, 201);

  const removed = await removeMember(profile.id, recorder.user.id);
  assert.equal(removed.status, 204);

  const afterRemoval = await request(app)
    .get(`/api/profiles/${profile.id}/observations`)
    .set(auth(recorder.token));
  assert.equal(afterRemoval.status, 404);
  assert.equal(afterRemoval.body.code, 'profile_not_found');

  // The same login still has its other, unrelated membership.
  const otherProfile = await request(app)
    .get(`/api/profiles/${MARGARET_PROFILE_ID}/observations`)
    .set(auth(recorder.token));
  assert.equal(otherProfile.status, 200);
});

test('only owners manage access and non-members cannot discover a profile', async () => {
  const profile = await createProfile('Owner Only Example');
  const invitation = await invite(profile.id, 'viewer@example.test', 'viewer');
  const joined = await accept(invitation.token, viewer);
  assert.equal(joined.status, 200);

  const memberList = await request(app)
    .get(`/api/profiles/${profile.id}/members`)
    .set(auth(owner.token));
  assert.equal(memberList.status, 200);

  const viewerList = await request(app)
    .get(`/api/profiles/${profile.id}/members`)
    .set(auth(viewer.token));
  assert.equal(viewerList.status, 403);
  assert.equal(viewerList.body.code, 'owner_only');

  const viewerInvite = await request(app)
    .post(`/api/profiles/${profile.id}/members/invitations`)
    .set(auth(viewer.token))
    .send({ email: 'someone@example.test', role: 'viewer' });
  assert.equal(viewerInvite.status, 403);
  assert.equal(viewerInvite.body.code, 'owner_only');

  const viewerPatch = await request(app)
    .patch(`/api/profiles/${profile.id}/members/${recorder.user.id}`)
    .set(auth(viewer.token))
    .send({ role: 'recorder' });
  assert.equal(viewerPatch.status, 403);

  const viewerRemove = await request(app)
    .delete(`/api/profiles/${profile.id}/members/${recorder.user.id}`)
    .set(auth(viewer.token));
  assert.equal(viewerRemove.status, 403);

  // A non-member gets the same not-found answer as a missing profile.
  const hiddenMembers = await request(app)
    .get(`/api/profiles/${profile.id}/members`)
    .set(auth(outsider.token));
  assert.equal(hiddenMembers.status, 404);
  assert.equal(hiddenMembers.body.code, 'profile_not_found');

  const hiddenInvitations = await request(app)
    .get(`/api/profiles/${profile.id}/members/invitations`)
    .set(auth(outsider.token));
  assert.equal(hiddenInvitations.status, 404);
});

test('recorder corrections keep the author and owners can correct any entry', async () => {
  const profile = await createProfile('Correction Example');
  const recorderInvitation = await invite(
    profile.id,
    'recorder@example.test',
    'recorder'
  );
  const viewerInvitation = await invite(profile.id, 'viewer@example.test', 'viewer');
  assert.equal((await accept(recorderInvitation.token, recorder)).status, 200);
  assert.equal((await accept(viewerInvitation.token, viewer)).status, 200);

  const created = await request(app)
    .post(`/api/profiles/${profile.id}/observations`)
    .set(auth(recorder.token))
    .send(bloodPressure({ bpSystolic: 124 }));
  assert.equal(created.status, 201);
  assert.equal(created.body.observation.authorAccountId, recorder.user.id);
  assert.equal(created.body.observation.profileId, profile.id);

  const ownCorrection = await request(app)
    .put(`/api/profiles/${profile.id}/observations/${created.body.observation.id}`)
    .set(auth(recorder.token))
    .send(bloodPressure({ bpSystolic: 126 }));
  assert.equal(ownCorrection.status, 200);
  assert.equal(ownCorrection.body.observation.bpSystolic, 126);
  assert.equal(ownCorrection.body.observation.authorAccountId, recorder.user.id);

  const ownerCorrection = await request(app)
    .put(`/api/profiles/${profile.id}/observations/${created.body.observation.id}`)
    .set(auth(owner.token))
    .send(bloodPressure({ bpSystolic: 127 }));
  assert.equal(ownerCorrection.status, 200);
  assert.equal(ownerCorrection.body.observation.bpSystolic, 127);
  assert.equal(ownerCorrection.body.observation.authorAccountId, recorder.user.id);

  const viewerCorrection = await request(app)
    .put(`/api/profiles/${profile.id}/observations/${created.body.observation.id}`)
    .set(auth(viewer.token))
    .send(bloodPressure({ bpSystolic: 128 }));
  assert.equal(viewerCorrection.status, 403);
  assert.equal(viewerCorrection.body.code, 'read_only');
});
