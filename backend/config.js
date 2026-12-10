const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '.env') });

const config = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT || 5001),
  appOrigin: process.env.APP_ORIGIN || 'http://localhost:3000',
  databaseUrl: process.env.DATABASE_URL,
  sessionSecret: process.env.SESSION_SECRET,
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 24),
  seedPassword: process.env.SEED_PASSWORD,
};

if (!config.databaseUrl) {
  throw new Error('DATABASE_URL is required. Copy backend/.env.example to backend/.env.');
}

if (!config.sessionSecret || config.sessionSecret.length < 32) {
  throw new Error('SESSION_SECRET must be at least 32 characters.');
}

module.exports = config;
