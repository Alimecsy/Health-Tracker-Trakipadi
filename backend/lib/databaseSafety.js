/**
 * Guards for destructive database work.
 *
 * The test suite drops the public schema. It must never do that through the
 * ordinary application DATABASE_URL, even when NODE_ENV happens to be "test".
 * Tests therefore use TEST_DATABASE_URL, which has to be explicit, disposable
 * and different from the app database.
 */

function parseDatabaseTarget(connectionString) {
  if (typeof connectionString !== 'string' || !connectionString.trim()) {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(connectionString);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    return null;
  }

  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!parsed.hostname || !database) {
    return null;
  }

  return {
    host: parsed.hostname.toLowerCase(),
    port: parsed.port || '5432',
    database,
  };
}

function isSameDatabaseTarget(left, right) {
  return (
    left.host === right.host &&
    left.port === right.port &&
    left.database === right.database
  );
}

function looksLikeTestDatabase(name) {
  return /(^|[-_])test($|[-_])/i.test(name);
}

function assertSafeTestDatabase({ testUrl, appUrl, nodeEnv = 'test' } = {}) {
  if (nodeEnv !== 'test') {
    throw new Error('Refusing to use TEST_DATABASE_URL outside NODE_ENV=test.');
  }

  if (!testUrl) {
    throw new Error(
      'TEST_DATABASE_URL is required when NODE_ENV=test. Point it at a dedicated disposable test database.'
    );
  }

  const target = parseDatabaseTarget(testUrl);
  if (!target) {
    throw new Error('TEST_DATABASE_URL must be a valid postgres:// connection string.');
  }

  if (!looksLikeTestDatabase(target.database)) {
    throw new Error(
      `Refusing to use "${target.database}" as a test database. Its name must clearly identify it as disposable (for example health_tracker_test).`
    );
  }

  const appTarget = parseDatabaseTarget(appUrl);
  if (appTarget && isSameDatabaseTarget(target, appTarget)) {
    throw new Error(
      'TEST_DATABASE_URL points at the application database. Use a separate database for tests.'
    );
  }

  return target;
}

function assertSafeResetTarget({
  connectionString,
  appUrl,
  testUrl,
  nodeEnv,
  allowNonTestReset = false,
} = {}) {
  const target = parseDatabaseTarget(connectionString);
  if (!target) {
    throw new Error('A valid database connection string is required before resetting the schema.');
  }

  if (nodeEnv === 'test') {
    const expected = assertSafeTestDatabase({ testUrl, appUrl, nodeEnv });

    if (!isSameDatabaseTarget(target, expected)) {
      throw new Error(
        'Refusing to reset: the target does not match TEST_DATABASE_URL.'
      );
    }

    return target;
  }

  if (!allowNonTestReset) {
    throw new Error('Refusing to reset a non-test database. Set ALLOW_DB_RESET=1 to allow it.');
  }

  return target;
}

module.exports = {
  parseDatabaseTarget,
  isSameDatabaseTarget,
  looksLikeTestDatabase,
  assertSafeTestDatabase,
  assertSafeResetTarget,
};
