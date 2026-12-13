const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  assertSafeTestDatabase,
  assertSafeResetTarget,
} = require('../lib/databaseSafety');
const { runMigrations } = require('../scripts/migrate');

const APP_URL = 'postgresql://pilot:secret@db.example.test:5432/health_tracker';
const TEST_URL =
  'postgresql://pilot:secret@db.example.test:5432/health_tracker_test';

test('test configuration requires an explicit TEST_DATABASE_URL', () => {
  assert.throws(
    () =>
      assertSafeTestDatabase({
        testUrl: undefined,
        appUrl: APP_URL,
        nodeEnv: 'test',
      }),
    /TEST_DATABASE_URL is required/
  );
});

test('test configuration refuses a database that is not clearly disposable', () => {
  assert.throws(
    () =>
      assertSafeTestDatabase({
        testUrl: 'postgresql://pilot:secret@db.example.test:5432/health_tracker',
        appUrl: undefined,
        nodeEnv: 'test',
      }),
    /must clearly identify it as disposable/
  );
});

test('test configuration refuses the application database, even with the test flag', () => {
  assert.throws(
    () =>
      assertSafeTestDatabase({
        testUrl: TEST_URL,
        appUrl: TEST_URL,
        nodeEnv: 'test',
      }),
    /points at the application database/
  );
});

function loadConfigInChild(env) {
  return spawnSync(process.execPath, ['-e', "require('./config')"], {
    cwd: path.join(__dirname, '..'),
    env,
    encoding: 'utf8',
  });
}

test('backend startup aborts when test mode has no TEST_DATABASE_URL', () => {
  const env = { ...process.env, NODE_ENV: 'test', DATABASE_URL: APP_URL };
  delete env.TEST_DATABASE_URL;

  const result = loadConfigInChild(env);

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /TEST_DATABASE_URL is required/);
});

test('backend startup aborts when test settings point at the app database', () => {
  const result = loadConfigInChild({
    ...process.env,
    NODE_ENV: 'test',
    DATABASE_URL: TEST_URL,
    TEST_DATABASE_URL: TEST_URL,
  });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /points at the application database/);
});

test('the reset guard rejects a conflicting target before opening a connection', async () => {
  // Port 1 would fail immediately if the guard did not run first. The error
  // must be the guard's message, not a connection error.
  await assert.rejects(
    runMigrations({
      reset: true,
      connectionString: 'postgresql://pilot:secret@127.0.0.1:1/health_tracker',
    }),
    /does not match TEST_DATABASE_URL/
  );
});

test('the reset guard accepts the dedicated test database', () => {
  const target = assertSafeResetTarget({
    connectionString: TEST_URL,
    appUrl: APP_URL,
    testUrl: TEST_URL,
    nodeEnv: 'test',
  });

  assert.equal(target.database, 'health_tracker_test');
});

test('a non-test reset still requires an explicit override', () => {
  assert.throws(
    () =>
      assertSafeResetTarget({
        connectionString: APP_URL,
        appUrl: APP_URL,
        testUrl: undefined,
        nodeEnv: 'development',
        allowNonTestReset: false,
      }),
    /ALLOW_DB_RESET=1/
  );
});
