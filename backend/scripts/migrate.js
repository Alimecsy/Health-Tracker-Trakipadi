const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const MIGRATIONS_DIR = path.join(__dirname, '..', 'migrations');
const MIGRATION_LOCK_KEY = 814723;

async function runMigrations({ reset = false, connectionString = process.env.DATABASE_URL } = {}) {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set');
  }

  if (reset && process.env.NODE_ENV !== 'test' && process.env.ALLOW_DB_RESET !== '1') {
    throw new Error('Refusing to reset a non-test database. Set ALLOW_DB_RESET=1 to allow it.');
  }

  const client = new Client({ connectionString });
  await client.connect();

  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);

    if (reset) {
      await client.query('DROP SCHEMA public CASCADE');
      await client.query('CREATE SCHEMA public');
    }

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const applied = new Set(
      (await client.query('SELECT id FROM schema_migrations')).rows.map((row) => row.id)
    );

    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((file) => file.endsWith('.sql'))
      .sort();

    for (const file of files) {
      if (applied.has(file)) continue;

      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log(`applied ${file}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${error.message}`);
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]).catch(() => {});
    await client.end();
  }
}

if (require.main === module) {
  runMigrations({ reset: process.argv.includes('--reset') })
    .then(() => console.log('migrations complete'))
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}

module.exports = { runMigrations };
