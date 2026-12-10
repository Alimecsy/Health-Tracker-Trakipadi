const config = require('../config');
const { pool } = require('../db');
const { seedFixtures } = require('./seedData');

seedFixtures({ password: config.seedPassword })
  .then(({ accounts, observationCount }) => {
    console.log('Synthetic fixtures ready:');
    console.log(`  accounts: ${accounts.join(', ')}`);
    console.log('  profiles: Margaret Example (owner/viewer/recorder), Tom Example (outsider)');
    console.log(`  observations: up to ${observationCount} for Margaret Example`);
    console.log('  password: read SEED_PASSWORD from backend/.env (not printed)');
  })
  .then(() => pool.end())
  .catch(async (error) => {
    console.error('Seed failed:', error.message);
    await pool.end();
    process.exit(1);
  });
