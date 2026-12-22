const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const request = require('supertest');
const app = require('../app');
const config = require('../config');
const { pool, query } = require('../db');
const { runMigrations } = require('../scripts/migrate');
const { seedFixtures } = require('../scripts/seedData');
const { parseDatabaseTarget } = require('../lib/databaseSafety');
const { verifyPassword } = require('../lib/auth');
const {
  createFirstAccount,
  FirstAccountError,
} = require('../lib/firstAccount');
const {
  provisionInvitedAccount,
  ProvisioningError,
} = require('../lib/provisioning');

const BACKEND_DIR = path.join(__dirname, '..');
const TEST_DATABASE = parseDatabaseTarget(config.testDatabaseUrl).database;
const PASSWORD = 'first-account-test-password-1';
const OTHER_PASSWORD = 'first-account-test-password-2';

function validInput(overrides = {}) {
  return {
    email: 'first-owner@example.test',
    name: 'First Owner',
    password: PASSWORD,
    operatorVerifiedEmail: true,
    targetDatabase: TEST_DATABASE,
    ...overrides,
  };
}

async function resetEmpty() {
  await runMigrations({ reset: true });
}

async function accountRows() {
  const { rows } = await query(
    'SELECT id, email, display_name, password_hash, email_verified_at FROM accounts ORDER BY created_at, email'
  );
  return rows;
}

before(async () => {
  await resetEmpty();
});

after(async () => {
  await pool.end();
});

test('creates the first verified account on an empty database, then sign-in and profile ownership work', async () => {
  const result = await createFirstAccount(validInput());

  assert.equal(result.account.email, 'first-owner@example.test');
  assert.equal(result.database, TEST_DATABASE);

  const rows = await accountRows();
  assert.equal(rows.length, 1);
  assert.ok(rows[0].email_verified_at, 'account must be verified');
  assert.notEqual(rows[0].password_hash, PASSWORD);
  assert.equal(await verifyPassword(PASSWORD, rows[0].password_hash), true);

  // The person signs in through the normal login path...
  const login = await request(app)
    .post('/api/auth/login')
    .send({ email: 'first-owner@example.test', password: PASSWORD });
  assert.equal(login.status, 200);

  // ...and creates the first patient profile through the existing UI/API,
  // becoming its owner. No profile exists before this step.
  const created = await request(app)
    .post('/api/profiles')
    .set('Authorization', `Bearer ${login.body.token}`)
    .send({ displayName: 'Synthetic Patient' });
  assert.equal(created.status, 201);
  assert.equal(created.body.profile.role, 'owner');
  assert.equal(created.body.profile.displayName, 'Synthetic Patient');

  const listed = await request(app)
    .get('/api/profiles')
    .set('Authorization', `Bearer ${login.body.token}`);
  assert.equal(listed.status, 200);
  assert.equal(listed.body.profiles.length, 1);
  assert.equal(listed.body.profiles[0].id, created.body.profile.id);
});

test('refuses a second first account (same or different email) without touching the first', async () => {
  await assert.rejects(createFirstAccount(validInput({ password: OTHER_PASSWORD })), (error) => {
    assert.ok(error instanceof FirstAccountError);
    assert.equal(error.code, 'account_exists');
    return true;
  });
  await assert.rejects(
    createFirstAccount(validInput({ email: 'someone-else@example.test' })),
    (error) => error instanceof FirstAccountError && error.code === 'account_exists'
  );

  const rows = await accountRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, 'first-owner@example.test');
});

test('concurrent first-account attempts produce exactly one account', async () => {
  await resetEmpty();

  const outcomes = await Promise.allSettled([
    createFirstAccount(validInput({ email: 'racer-a@example.test' })),
    createFirstAccount(
      validInput({ email: 'racer-b@example.test', password: OTHER_PASSWORD })
    ),
  ]);

  const fulfilled = outcomes.filter((outcome) => outcome.status === 'fulfilled');
  const rejected = outcomes.filter((outcome) => outcome.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.ok(rejected[0].reason instanceof FirstAccountError);
  assert.equal(rejected[0].reason.code, 'account_exists');

  const rows = await accountRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, fulfilled[0].value.account.email);
});

test('refuses without independent email verification and creates nothing', async () => {
  await resetEmpty();

  await assert.rejects(
    createFirstAccount(validInput({ operatorVerifiedEmail: false })),
    (error) =>
      error instanceof FirstAccountError && error.code === 'email_verification_required'
  );
  assert.equal((await accountRows()).length, 0);
});

test('refuses when the confirmed target is not the connected database', async () => {
  await assert.rejects(
    createFirstAccount(validInput({ targetDatabase: 'definitely_not_this_database' })),
    (error) => error instanceof FirstAccountError && error.code === 'target_mismatch'
  );
  assert.equal((await accountRows()).length, 0);
});

test('rejects invalid email, short password, and blank name without creating an account', async () => {
  for (const overrides of [
    { email: 'not-an-email' },
    { password: 'short' },
    { name: '   ' },
  ]) {
    await assert.rejects(createFirstAccount(validInput(overrides)));
  }
  assert.equal((await accountRows()).length, 0);
});

test('CLI refuses without the verification flag before prompting or writing', () => {
  const result = spawnSync(
    process.execPath,
    [
      path.join(BACKEND_DIR, 'scripts/provisionFirstAccount.js'),
      '--email',
      'cli-owner@example.test',
      '--name',
      'CLI Owner',
      '--confirm-target',
      TEST_DATABASE,
    ],
    { cwd: BACKEND_DIR, input: '', encoding: 'utf8', timeout: 30000 }
  );

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--confirm-email-verified/);
  assert.equal(result.stdout.includes('cli-owner@example.test'), false);
});

test('CLI creates the first account from hidden stdin entry and never prints the password', async () => {
  const secret = 'cli-hidden-password-value-9';
  const result = spawnSync(
    process.execPath,
    [
      path.join(BACKEND_DIR, 'scripts/provisionFirstAccount.js'),
      '--email',
      'cli-owner@example.test',
      '--name',
      'CLI Owner',
      '--confirm-email-verified',
      '--confirm-target',
      TEST_DATABASE,
    ],
    {
      cwd: BACKEND_DIR,
      input: `${secret}\n${secret}\n`,
      encoding: 'utf8',
      timeout: 60000,
    }
  );

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /cli-owner@example\.test/);
  assert.equal(result.stdout.includes(secret), false);
  assert.equal(result.stderr.includes(secret), false);

  const rows = await accountRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, 'cli-owner@example.test');
});

function runPty(mode, email, password) {
  const helper = path.join(__dirname, 'helpers', 'pty_password_runner.py');
  const result = spawnSync(
    'python3',
    [
      helper,
      mode,
      process.execPath,
      path.join(BACKEND_DIR, 'scripts/provisionFirstAccount.js'),
      BACKEND_DIR,
      email,
      'PTY Owner',
      TEST_DATABASE,
      password,
    ],
    { cwd: BACKEND_DIR, encoding: 'utf8', timeout: 90000, env: process.env }
  );
  return result;
}

function parsePtyResult(result) {
  const line = (result.stdout || '').trim().split('\n').filter(Boolean).pop();
  return JSON.parse(line);
}

test('PTY: interactive entry hides the secret and restores echo afterwards', async (t) => {
  await resetEmpty();
  const secret = 'pty-hidden-password-value-7';
  const result = runPty('normal', 'pty-owner@example.test', secret);
  if (result.error && result.error.code === 'ENOENT') {
    t.skip('python3 unavailable for PTY helper');
    return;
  }
  const parsed = parsePtyResult(result);
  assert.equal(parsed.exitCode, 0, parsed.transcriptRedacted);
  assert.equal(parsed.passwordInTranscript, false);
  assert.equal(parsed.echoRestored, true);
  assert.equal(result.stdout.includes(secret), false);

  const rows = await accountRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, 'pty-owner@example.test');
});

test('PTY: unavailable stty aborts before the prompt and creates no account', async (t) => {
  await resetEmpty();
  const secret = 'pty-no-stty-password-value-7';
  const result = runPty('no-stty', 'pty-nostty@example.test', secret);
  if (result.error && result.error.code === 'ENOENT') {
    t.skip('python3 unavailable for PTY helper');
    return;
  }
  const parsed = parsePtyResult(result);
  assert.notEqual(parsed.exitCode, 0);
  assert.equal(parsed.promptsSeen, 0, 'prompt must not appear before echo suppression succeeds');
  assert.equal(parsed.passwordInTranscript, false);
  assert.equal(parsed.echoRestored, true);
  assert.equal((await accountRows()).length, 0);
});

test('PTY: SIGINT cancellation restores echo and creates no account', async (t) => {
  await resetEmpty();
  const secret = 'pty-cancel-password-value-7';
  const result = runPty('cancel', 'pty-cancel@example.test', secret);
  if (result.error && result.error.code === 'ENOENT') {
    t.skip('python3 unavailable for PTY helper');
    return;
  }
  const parsed = parsePtyResult(result);
  assert.notEqual(parsed.exitCode, 0);
  assert.equal(parsed.passwordInTranscript, false);
  assert.equal(parsed.echoRestored, true, 'terminal echo must be restored after cancellation');
  assert.equal((await accountRows()).length, 0);
});

test('preserves existing accounts and invitation rules when accounts already exist', async () => {
  await resetEmpty();
  await seedFixtures({ password: process.env.SEED_PASSWORD });
  const beforeRows = await accountRows();
  assert.equal(beforeRows.length, 4);

  await assert.rejects(
    createFirstAccount(validInput()),
    (error) => error instanceof FirstAccountError && error.code === 'account_exists'
  );

  // The separate invitee path is unchanged: without an outstanding
  // invitation it still refuses, and first-account creation did not
  // silently provision anyone.
  await assert.rejects(
    provisionInvitedAccount({
      email: 'never-invited@example.test',
      name: 'Never Invited',
      password: 'invitee-password-value-1',
      operatorVerifiedEmail: true,
    }),
    (error) => error instanceof ProvisioningError && error.code === 'invitation_required'
  );

  const afterRows = await accountRows();
  assert.deepEqual(
    afterRows.map((row) => row.email),
    beforeRows.map((row) => row.email)
  );
});

test('server binds loopback only and serves /api/health', async () => {
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const chosen = probe.address().port;
      probe.close(() => resolve(chosen));
    });
  });

  const child = spawn(process.execPath, [path.join(BACKEND_DIR, 'server.js')], {
    cwd: BACKEND_DIR,
    env: { ...process.env, PORT: String(port), API_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  child.stderr.on('data', (chunk) => {
    output += chunk;
  });

  try {
    const deadline = Date.now() + 30000;
    let healthy = false;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/health`);
        if (response.ok) {
          healthy = true;
          break;
        }
      } catch {
        // Still starting.
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.ok(healthy, `server did not become healthy; output:\n${output}`);

    const { execFileSync } = require('node:child_process');
    const listeners = execFileSync(
      'lsof',
      ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'],
      { encoding: 'utf8' }
    );
    assert.match(listeners, new RegExp(`127\\.0\\.0\\.1:${port}`));
    assert.equal(listeners.includes(`*:${port}`), false);
    assert.equal(listeners.includes(`[::]:${port}`), false);
  } finally {
    child.kill('SIGTERM');
    await Promise.race([
      new Promise((resolve) => child.once('exit', resolve)),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});
