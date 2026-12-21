const config = require('./config');
const app = require('./app');
const { pool } = require('./db');

async function start() {
  await pool.query('SELECT 1');

  const server = app.listen(config.port, config.host, () => {
    console.log(`Health Tracker API listening on http://${config.host}:${config.port}`);
  });

  const shutdown = async (signal) => {
    console.log(`${signal} received, shutting down`);
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((error) => {
  console.error('Failed to start API:', error.message);
  process.exit(1);
});
