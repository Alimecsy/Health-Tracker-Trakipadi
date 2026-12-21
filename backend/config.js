const path = require('path');
const { assertSafeTestDatabase } = require('./lib/databaseSafety');

require('dotenv').config({ path: path.join(__dirname, '.env') });

const nodeEnv = process.env.NODE_ENV || 'development';
const appDatabaseUrl = process.env.DATABASE_URL;
const testDatabaseUrl = process.env.TEST_DATABASE_URL;

let databaseUrl = appDatabaseUrl;

if (nodeEnv === 'test') {
  // Never let NODE_ENV=test alone approve a destructive reset against the
  // application database. Tests must opt in with TEST_DATABASE_URL.
  assertSafeTestDatabase({ testUrl: testDatabaseUrl, appUrl: appDatabaseUrl, nodeEnv });
  databaseUrl = testDatabaseUrl;
}

const config = {
  nodeEnv,
  // Loopback by default: the API is reached through the local reverse proxy.
  // API_HOST exists only so a developer can deliberately opt into a
  // different bind for local testing; the pilot always uses 127.0.0.1.
  host: process.env.API_HOST || '127.0.0.1',
  port: Number(process.env.PORT || 5001),
  appOrigin: process.env.APP_ORIGIN || 'http://localhost:3000',
  databaseUrl,
  appDatabaseUrl,
  testDatabaseUrl,
  sessionSecret: process.env.SESSION_SECRET,
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 24),
  seedPassword: process.env.SEED_PASSWORD,
};

if (!config.databaseUrl) {
  throw new Error(
    'DATABASE_URL is required. Copy backend/.env.example to backend/.env.'
  );
}

if (!config.sessionSecret || config.sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must be at least 32 characters.');
}

module.exports = config;
