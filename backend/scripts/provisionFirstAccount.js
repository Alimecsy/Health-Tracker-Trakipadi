/**
 * Operator-only bootstrap for the first account on an empty database.
 *
 * Creates exactly one verified account — no profile, no invitation bypass.
 * The person signs in afterwards and creates the first patient profile
 * through the existing UI. Refuses to run when any account already exists,
 * when the connected database is not the explicitly confirmed target, or
 * when the operator has not confirmed independent email verification.
 *
 * The password is read interactively with terminal echo disabled (or from
 * piped stdin for automation) and must be entered twice. It is never taken
 * from arguments, never read from the environment, and never printed.
 *
 * Usage:
 *   npm run provision:first-account -- \
 *     --email owner@example.org --name "Owner Name" \
 *     --confirm-email-verified --confirm-target <database-name>
 */
const fs = require('fs');
const { execFileSync } = require('child_process');
const { ZodError } = require('zod');
const { pool } = require('../db');
const { createFirstAccount, FirstAccountError } = require('../lib/firstAccount');

function option(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : undefined;
}

function usage() {
  console.error(
    'Usage: npm run provision:first-account -- ' +
      '--email <email> --name <display name> ' +
      '--confirm-email-verified --confirm-target <database-name>\n' +
      'The password is prompted for twice with echo disabled; it is never an argument.'
  );
}

function readLineFromStdin() {
  const chunks = [];
  const buffer = Buffer.alloc(1);
  for (;;) {
    const bytesRead = fs.readSync(0, buffer, 0, 1, null);
    if (bytesRead === 0) break; // EOF
    const byte = buffer[0];
    if (byte === 10) break; // \n
    chunks.push(byte);
  }
  return Buffer.from(chunks).toString('utf8').replace(/\r$/, '');
}

function setEcho(enabled) {
  try {
    execFileSync('stty', [enabled ? 'echo' : '-echo'], { stdio: 'inherit' });
  } catch {
    // Non-TTY stdin (piped input) has no echo to disable.
  }
}

function promptSecret(label) {
  const interactive = Boolean(process.stdin.isTTY);
  if (interactive) {
    process.stderr.write(label);
    setEcho(false);
  }
  try {
    return readLineFromStdin();
  } finally {
    if (interactive) {
      setEcho(true);
      process.stderr.write('\n');
    }
  }
}

async function main() {
  if (process.argv.includes('--help')) {
    usage();
    return;
  }

  const email = option('--email');
  const name = option('--name');
  const targetDatabase = option('--confirm-target');
  const operatorVerifiedEmail = process.argv.includes('--confirm-email-verified');

  if (!email || !name || !targetDatabase || !operatorVerifiedEmail) {
    usage();
    process.exitCode = 2;
    return;
  }

  const password = promptSecret('New account password: ');
  const confirmation = promptSecret('Confirm password: ');
  if (password !== confirmation) {
    console.error('Passwords did not match. Nothing was created.');
    process.exitCode = 1;
    return;
  }

  const result = await createFirstAccount({
    email,
    name,
    password,
    operatorVerifiedEmail,
    targetDatabase,
  });

  console.log(`Created first verified account: ${result.account.email}`);
  console.log(`Confirmed database target: ${result.database}`);
  console.log(
    'No patient profile was created. Sign in and create the first profile through the app.'
  );
}

main()
  .catch((error) => {
    if (error instanceof ZodError) {
      console.error(
        'First-account input is invalid:',
        error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
      );
    } else if (error instanceof FirstAccountError) {
      console.error(`First-account provisioning refused: ${error.message}`);
    } else {
      console.error('First-account provisioning failed:', error.message);
    }
    process.exitCode = 1;
  })
  .finally(() => pool.end());
