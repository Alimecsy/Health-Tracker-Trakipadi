/**
 * Operator-assisted provisioning for a first-time invitee.
 *
 * The account password is read from PROVISION_PASSWORD so it never appears in
 * shell history or command output. The operator must independently verify the
 * recipient's email address before passing --confirm-email-verified.
 *
 * Usage:
 *   PROVISION_PASSWORD='...' npm run provision:account -- \
 *     --email new@example.test --name "New Person" --confirm-email-verified
 */
const { ZodError } = require('zod');
const { pool } = require('../db');
const { ProvisioningError, provisionInvitedAccount } = require('../lib/provisioning');

function option(name) {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  return value && !value.startsWith('--') ? value : undefined;
}

function usage() {
  console.error(
    'Usage: PROVISION_PASSWORD=<at least 12 characters> ' +
      'npm run provision:account -- --email <email> --name <display name> ' +
      '--confirm-email-verified'
  );
}

async function main() {
  if (process.argv.includes('--help')) {
    usage();
    return;
  }

  const email = option('--email');
  const name = option('--name');
  const password = process.env.PROVISION_PASSWORD;
  const operatorVerifiedEmail = process.argv.includes('--confirm-email-verified');

  if (!email || !name || !password || !operatorVerifiedEmail) {
    usage();
    process.exitCode = 1;
    return;
  }

  const result = await provisionInvitedAccount({
    email,
    name,
    password,
    operatorVerifiedEmail,
  });

  console.log(`Provisioned verified account: ${result.account.email}`);
  console.log(`Outstanding invitations: ${result.invitationCount}`);
  console.log(
    'No patient profile was created. Share the password with the verified ' +
      'recipient through a separate secure channel; it is not printed here.'
  );
}

main()
  .catch((error) => {
    if (error instanceof ZodError) {
      console.error(
        'Provisioning input is invalid:',
        error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
      );
    } else if (error instanceof ProvisioningError) {
      console.error(`Provisioning refused: ${error.message}`);
    } else {
      console.error('Provisioning failed:', error.message);
    }
    process.exitCode = 1;
  })
  .finally(() => pool.end());
