# Deployment runbook and pilot preparation (#4)

Status: **preparation only.** This document was prepared after the
infrastructure assessment. No application has been deployed, no host has been
changed, and no real readings exist yet. Deployment itself needs the owner's
confirmation of host capacity/cost, the pilot hostname/DNS, and the
first-owner bootstrap decision in §6 before anything is installed.

Nothing in this runbook contains secrets. Configuration is named by variable
only; real values live in a mode-`0600` environment file owned by the service
user, outside the repository, and are never printed into tickets or logs.

## 1. What runs where

- **Frontend:** the Vite production build (`dist/`) served as static files by
  the host's existing reverse proxy. No Node process is needed to serve it.
- **API:** the Express backend (`backend/server.js`) bound explicitly to
  `127.0.0.1` (Issue #11), proxied at `/api/` by the reverse proxy on the
  same HTTPS origin. **Deployment gate:** the previously reviewed
  `server.js` omitted the bind address, and its `localhost` log line did not
  by itself prove a loopback-only socket. Do not expose the API until the
  #11 loopback change is merged and the deployment evidence records a
  verified loopback socket for the exact pilot port (e.g. `ss -tlnp` /
  `lsof` showing `127.0.0.1:<port>` and not `*:<port>` or `[::]:<port>`),
  plus a successful `GET /api/health` through the proxy.
- **Database:** a dedicated pilot database in its own isolated Neon project
  (free plan, in the same region as the existing development project). It was
  created empty in preparation and verified to contain no tables. No
  migrations have been applied to it in this step.
- **Sessions:** server-side rows in the database. The browser keeps the
  session token in `localStorage`; logout revokes the session server-side.
  The API process itself is stateless between restarts.

The previous `backend/README.md` is a stale mock-server description (it
mentions a register endpoint, in-memory storage, and a different port). This
runbook supersedes it; the code in `backend/` is authoritative.

## 2. Separation of databases

| Database | Purpose | Used by |
| --- | --- | --- |
| Development database | Day-to-day local development | `npm run dev` against local env files |
| Test database | Disposable backend test runs | Backend suite only, via the test-mode guard |
| **Pilot database** | **The phone pilot** | **The deployed API only** |

The separation is enforced in code, not just by convention:

- Test mode requires an explicit `TEST_DATABASE_URL` and refuses to run
  against the application database, even with test flags set.
- The destructive reset (`npm run db:reset`) validates its target before
  opening a connection and additionally requires an explicit non-test
  override in any non-test environment. That override must never be set for
  the pilot.
- Synthetic seed fixtures (fixed example accounts and readings) exist only
  for development/test databases. **Never run the seed script against the
  pilot database.**

## 3. Configuration (by variable name only)

Pilot API environment:

| Variable | Pilot value / rule |
| --- | --- |
| `DATABASE_URL` | **Pooled** pilot connection string for the API process (Neon pooling endpoint; see <https://neon.com/docs/connect/connection-pooling>). The startup check fails fast if it is missing. Migrations and dumps must never use this pooled value — see the direct-connection rule below. |
| `SESSION_SECRET` | At least 32 random characters. Startup refuses to boot without it. **Treat as immutable:** session tokens are looked up by an HMAC keyed with this secret (`lib/auth.js`), so changing it makes every existing token unfindable even though the session rows remain. Rotation therefore forces every signed-in phone to re-authenticate (planned logout-everywhere event, not a silent fix). Generate once, keep stable, back up with the env file. |
| `SESSION_TTL_HOURS` | Optional; default `24`. |
| `APP_ORIGIN` | The exact public `https://` origin of the pilot site, no trailing path. Used as the single allowed CORS origin. |
| `PORT` | Loopback port for the API (unused loopback ports only; bind stays on the host, the proxy is the only entry point). |
| `NODE_ENV` | `production`. |

Frontend build-time configuration:

| Variable | Pilot value / rule |
| --- | --- |
| `VITE_API_URL` | **`/api`** (same-origin relative path). This is baked into the bundle at build time. If it is unset, the bundle defaults to `http://localhost:5001/api`, which phones cannot reach — the build check in §4 must confirm the built assets contain no `localhost:5001` reference. |

**Two separate secret sources — never mix them.**

- **Runtime (API service):** the service `EnvironmentFile` contains only
  the pooled runtime values (`DATABASE_URL`, `SESSION_SECRET`, `PORT`,
  `API_HOST=127.0.0.1`, `APP_ORIGIN`, `NODE_ENV`, `SESSION_TTL_HOURS`). The
  direct connection string is **never** in this file and the API process
  never receives it.
- **Operator (one scoped invocation):** a separate operator-only env file
  (different path, same `0600` discipline, never the service file) defines
  exactly three values: `DATABASE_URL_DIRECT` (non-pooled pilot connection
  string), `EXPECTED_DATABASE` (independently specified expected database
  name), and `EXPECTED_DIRECT_HOST` (independently specified direct
  endpoint hostname). It does **not** contain the runtime `SESSION_SECRET`.
  Values must be **single-quoted** in this shell-sourced file: Neon
  connection strings contain `&` (multiple query parameters), which an
  unquoted assignment would split as a command separator and silently
  truncate the URL. (The runtime systemd `EnvironmentFile` is not
  shell-sourced and needs no quoting.)

**Canonical migration invocation.** Migrations run only through this one
invocation (referenced from §5; there is no unguarded shortcut). It unsets
any inherited settings first — so inherited-only values can never satisfy
it — then sources the operator file inside a subshell, requires all three
operator values, runs a Node preflight with the installed `pg` client
(same `DATABASE_URL` expansion, production mode), and only on preflight
success runs the migration with that same expansion. The checked target is
therefore the migrated target. Any failure (source error, missing value,
pooled/unexpected endpoint, query/connect failure, database mismatch)
exits non-zero **before** `migrate.js` is invoked. The connection string
is passed only through the environment (never argv, never printed; refusal
output is generic). The dummy `SESSION_SECRET` below exists solely because
`backend/config.js` validates its presence/length on import; migrations do
not sign anything, and the real runtime secret is never exposed to this
command. Invoke Node directly with its absolute binary: npm is only a
wrapper around the same command, and the service user may have Node
without npm on its `PATH`.

<!-- canonical-migration-invocation:start -->
```sh
(
  set -e
  cd <app-dir>/current/backend
  unset DATABASE_URL DATABASE_URL_DIRECT EXPECTED_DATABASE EXPECTED_DIRECT_HOST SESSION_SECRET NODE_ENV TEST_DATABASE_URL ALLOW_DB_RESET
  set -a; . <operator-env-file>; set +a
  : "${DATABASE_URL_DIRECT:?DATABASE_URL_DIRECT is required}"
  : "${EXPECTED_DATABASE:?EXPECTED_DATABASE is required}"
  : "${EXPECTED_DIRECT_HOST:?EXPECTED_DIRECT_HOST is required}"
  DATABASE_URL="$DATABASE_URL_DIRECT" \
  EXPECTED_DATABASE="$EXPECTED_DATABASE" \
  EXPECTED_DIRECT_HOST="$EXPECTED_DIRECT_HOST" \
  SESSION_SECRET='migration-preflight-dummy-not-a-real-secret' \
  NODE_ENV=production \
  <node-binary> <<'EOF'
const { Client } = require('pg');
(async () => {
  if (process.env.NODE_ENV !== 'production') throw new Error('production mode required');
  if (!process.env.DATABASE_URL) throw new Error('database URL required');
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query('select current_database() as database');
    if (!rows[0] || rows[0].database !== process.env.EXPECTED_DATABASE) {
      throw new Error('connected database does not match EXPECTED_DATABASE');
    }
    if (!client.host || client.host !== process.env.EXPECTED_DIRECT_HOST) {
      throw new Error('connected host does not match EXPECTED_DIRECT_HOST');
    }
    if (client.host.includes('-pooler.')) {
      throw new Error('pooled endpoint refused for migrations');
    }
    process.stdout.write('migration preflight ok\n');
  } finally {
    await client.end().catch(() => {});
  }
})().catch(() => {
  process.stderr.write('migration preflight refused\n');
  process.exit(1);
});
EOF
  DATABASE_URL="$DATABASE_URL_DIRECT" \
  SESSION_SECRET='migration-preflight-dummy-not-a-real-secret' \
  NODE_ENV=production \
  <node-binary> scripts/migrate.js
)
```
<!-- canonical-migration-invocation:end -->

This exact invocation was exercised against stub `pg`/migration stand-ins:
wrong-database, connect-failure, pooled-endpoint, unexpected-endpoint,
missing-variable, and inherited-only cases each refused with **zero**
migration executions; a clean-shell run with matching target identity
invoked the migration **exactly once**, in production mode.

Development/test-only variables that must **not** be set for the pilot API:
`SEED_PASSWORD`, `TEST_DATABASE_URL` (with `NODE_ENV=test`), and
`ALLOW_DB_RESET`. There is no self-registration endpoint; accounts are
created by an operator (see §6).

## 4. Build and release layout (build off-host)

Build on a development machine, not on the small shared host, and ship
artifacts. The host then only unpacks and restarts.

1. Build the frontend with the pilot API path baked in, then verify the
   output contains no development default:

   ```sh
   VITE_API_URL=/api npm run build
   grep -r "localhost:5001" dist/   # must print nothing
   ```

2. Install backend production dependencies in the staging copy
   (`npm ci --omit=dev` in `backend/`). The backend dependencies are pure
   JavaScript; the same build works on the host's Node 20+ runtime.
3. Package one release by **explicit allowlist** — copy only the paths
   below, never the working tree wholesale (a checkout contains a
   development `backend/.env`, logs, and dumps that must not ship):

   ```sh
   mkdir -p releases/<git-sha>/backend
   cp -R dist releases/<git-sha>/dist
   rsync -a backend/server.js backend/app.js backend/config.js backend/db.js \
     backend/package.json backend/package-lock.json \
     backend/lib backend/routes backend/scripts backend/migrations \
     releases/<git-sha>/backend/
   cp docs/deployment-runbook.md releases/<git-sha>/
   # Install production deps into releases/<git-sha>/backend/node_modules in staging.
   find releases/<git-sha> \( -name '.env*' -o -name '*.pem' -o -name '*.key' \
     -o -name '*.log' -o -name '*.dump' -o -name '*.sql.dump' \) -print
   ```

   The `find` verification must print nothing (the shipped
   `backend/migrations/*.sql` files are allowlisted code, not dumps).
   Credentials, environment files, application logs, and database dumps are
   excluded by construction, and the check proves it before anything leaves
   the build machine. The release directory on the host is owned by the
   service user.
4. Point the service at the release through a `current` symlink (see §7).
   Keep at least the previous release for rollback (§9).

Runtime prerequisites on the host: Node.js ≥ 20 (the recommended host already
runs a Node 22 runtime for another application; the API needs no npm at
runtime if dependencies are shipped pre-installed).

## 5. Database migrations

- Apply **only** through the canonical invocation in §3 (scoped operator
  subshell: direct connection, Node preflight, then migration with the same
  target expansion). Do not use a bare `npm run migrate` /
  `node scripts/migrate.js` shortcut: without the preflight there is no
  target-identity, endpoint, or production-mode check. `migrate.js` takes a
  session-level advisory lock — correct on a direct connection, unsafe
  through the pooler. Migrations run in filename order inside per-file
  transactions and applied files are recorded in `schema_migrations`, so
  re-running is a no-op.
- Current set: accounts/sessions, profiles/memberships, invitations,
  observations, observation context (explicit waking date and reported
  glucose context), and the optimistic row `version` used by conflict
  resolution.
- Before the first migration against the pilot database, take the backup in
  §8. Migrations `0005`–`0006` are additive (nullable/defaulted columns), so
  the previous code release can still run against a migrated database —
  that is what makes code-only rollback (§9) safe.
- **Never** run `npm run db:reset` on the pilot database.

## 6. First owner on an empty database

There is now a supported bootstrap path, implemented in the separate
Issue #11 code PR (this runbook PR remains documentation-only):

- `npm run provision:first-account` (operator-only CLI, no HTTP endpoint)
  creates **exactly one verified account and nothing else**. It requires
  the operator to pass both `--confirm-email-verified` (independent,
  out-of-band verification by the operator) and `--confirm-target
  <database-name>` matching the connected database, and it prompts for the
  password twice with echo disabled — never as an argument, never printed.
- The empty-check and insert are atomic: one transaction under a
  transaction-scoped advisory lock refuses if *any* account exists, so
  concurrent attempts (same or different emails) cannot both succeed, and
  failures roll back.
- The person then signs in normally and creates the first patient profile
  through the existing UI, becoming its owner.
- **First use is gated on the corrected interactive prompt:** the CLI must
  be the version from the #11 implementation PR (#12) as revised in review,
  where terminal echo suppression must succeed before any prompt or read
  (aborting with no provisioning on failure, restoring terminal state on
  completion/error/interruption). Do not use an earlier prompt revision for
  the pilot's first account.
- The invitee path is unchanged: `provision:account` still requires an
  outstanding invitation, and the seed script still creates only synthetic
  development fixtures. Neither is a bootstrap shortcut.

**Target separation for this rule.** The CLI was developed and tested only
against disposable synthetic databases. At deployment time it runs exactly
once, against the pilot database, with the intended owner present; the
pilot's first login is reserved for that intended owner. Synthetic accounts
from development/test fixtures must never be created on the pilot database,
and `seed` must never be run against it. The pilot database is also never
reset (§2, §5).

## 7. HTTPS, proxy, service, and restart

### HTTPS option (no new recurring cost)

Use a subdomain of an existing owner-controlled domain already served by the
host's reverse proxy (Caddy, automatic HTTPS). The owner confirms the zone
and adds one DNS `A` record for the pilot subdomain pointing at the chosen
host (a deployment-step action, not done in preparation). Caddy then obtains
and renews the certificate automatically. Requirements and limits:

- Renewal needs inbound 80/443 reachability and the DNS record to keep
  pointing at the host; a stale/wrong `AAAA` record can break IPv6 clients.
- No dedicated domain purchase is needed. Alternatives were considered and
  rejected for the pilot: bare-IP HTTP (unacceptable for health data and
  breaks secure-context features), self-signed/internal certificates
  (browser warnings on phones), and tunnel services (extra vendor
  dependency for a same-origin app that the existing proxy can serve).

On the chosen host the proxy listens on 80/443 publicly and application
ports are loopback-only. The pilot API uses a free loopback port. Caddy
routing must preserve the `/api/` prefix (no prefix stripping) and limit
the static root to the frontend `dist/` directory of the current release
only — never the repository root or the backend directory:

```caddyfile
<pilot-hostname> {
	 handle /api/* {
		 reverse_proxy 127.0.0.1:5001
	 }

	 handle {
		 root * <app-dir>/current/dist
		 try_files {path} /index.html
		 file_server
	 }
}
```

(`127.0.0.1:5001` is the #11 loopback bind from §1; the static root contains
only built assets — no `.env`, source, or backend files.) Add the site
block, validate the proxy configuration (`caddy validate`), then reload —
never restart unrelated services for this.

### Service definition (template)

Install an OS service (user and paths are placeholders set at deployment):

```ini
[Unit]
Description=Trakipadi API
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=<service-user>
WorkingDirectory=<app-dir>/current/backend
EnvironmentFile=<secret-env-file>
ExecStart=<node-binary> server.js
Restart=on-failure
RestartSec=3
MemoryMax=256M
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
```

`MemoryMax` is a **provisional** starting cap (256M), not a measured
guarantee: it sits well above the API's expected pilot-sized working set so
a leak or spike cannot starve the host's other applications, and the
database connection pool is capped at 10 in code. Measure the API's actual
resident memory during the synthetic smoke/pilot soak (service
`MemoryCurrent`) and adjust the cap by a reviewed change if measurements
demand it.

### Restart behaviour (verified in code)

- API restart: sessions live in the database, so signed-in phones stay
  signed in; the next request simply reconnects. Verify with the smoke
  checks in §10.
- Sign-out: the server revokes the session row and the client clears its
  cached readings, token, and active-profile selection. Reopening the app
  offline after sign-out must show the sign-in screen only (pilot checklist
  verifies this on a real phone).
- Host restart is **outside the pilot walkthrough**: rebooting a shared
  host affects other applications, so it happens only if separately
  scheduled and approved with the host's other users — not as a pilot
  checklist step. (The service is installed to start on boot regardless,
  `WantedBy=multi-user.target`, whenever such an approved reboot occurs.)

## 8. Backup and isolated restore

Backup (before migrations, and on a schedule decided by the owner):

- Neon point-in-time recovery / a pre-change branch on the pilot project is
  the primary safety net; additionally take a logical dump over the
  **direct** (non-pooled) connection inside the same scoped operator
  subshell pattern as §3 (direct endpoint + expected-target verification
  before any work, connection passed through the environment rather than
  as a command-line argument), to encrypted storage off the host. Prefer a
  dump client matching the server's major version.

Isolated restore rehearsal — **executed locally** (procedure below is the
record of the rehearsal actually run, against disposable synthetic targets
only; the pilot database was not involved):

1. **Separate targets.** Seed an isolated *synthetic source* database
   (disposable test database with synthetic fixtures), dump it, and restore
   into a *distinct empty disposable target* (a throwaway local PostgreSQL
   cluster created for the rehearsal). Synthetic accounts exist only on
   these disposable targets — never on the pilot.
2. **Verify target identity before any write.** Confirm the target's
   `current_database()` equals the intended disposable target name, it is
   not the source, and its public schema contains **zero tables**. If any
   check fails, stop. Because the verified-empty target needs no cleaning,
   never use destructive `--clean` semantics against a non-empty or
   pre-existing target.
3. **Restore fail-on-error.** Restore with errors as hard failures (e.g.
   `psql -v ON_ERROR_STOP=1`, or `pg_restore` with its exit status checked);
   any error aborts the rehearsal. Note on versions: the rehearsal source
   server was one major version newer than the local rehearsal target, so
   dump-only lines for features the target lacks (newer `SET` parameters,
   psql meta-commands, column storage parameters) were stripped; a
   deployment rehearsal should restore into a same-major-version target
   (e.g. a Neon branch) and need no stripping.
4. **Compare records and roles.** Row counts matched source-vs-target
   exactly afterwards: accounts, patient profiles, memberships by role,
   invitations, observations by kind, plus spot sums (e.g. blood-pressure
   systolic total, fasting-context and waking-date counts).
5. **Test login on the restored target.** Point a local API instance at the
   restored target purely through its environment and sign in with the
   synthetic source's owner account: login succeeded and the profile list
   showed the expected owner membership. The rehearsal target and dump were
   deleted afterwards.

A seed run is **not** restore evidence: seeding proves migration+fixture
creation, while the rehearsal above additionally proves dump/restore
fidelity and login against restored data. Re-running the backend suite's
reset-and-seed cycle remains useful regression evidence for migrations, but
must be reported as such, not as a restore.

Not yet done (deployment step): a restore rehearsal into a same-major
Neon branch of the pilot project using a pilot backup, once the pilot
database holds data worth protecting. The pilot database is never used as
a rehearsal source or target, and is never reset.

## 9. Rollback

1. Repoint the `current` symlink to the previous release directory.
2. Restart the service (`systemctl restart <service>`).
3. Smoke-test `/api/health` and sign-in.

Migrations are forward-only; there are no down-migrations and the pilot
database is never reset. Code rollback after `0005`/`0006` is safe because
the columns are nullable/defaulted and older code simply does not read
them. If a migration itself fails, its transaction rolls back and the
previous release remains the running one.

**First deployment (no previous release to roll back to):** stop/disable
the service and remove or disable the pilot site block in the proxy
(reload), leaving the pilot database untouched and preserved. Fix forward
with a corrected build, or — only with explicit owner approval, because it
is a destructive restore into the pilot database — restore the
pre-migration backup taken in §8. Never reset the pilot database to escape
a failed first deployment, and never point the pilot service at the
development or test databases as a shortcut.

## 10. Deployment smoke checks — pilot starts empty

**No synthetic observations ever go on the pilot.** All synthetic entry,
correction, retry, conflict, restart, and two-phone role tests run only
against an isolated disposable environment (the §8 rehearsal target or an
equivalent disposable deployment) on a **distinct origin** with clean
browser profiles. Before switching any device/browser between that
environment and the pilot, verify it is signed out and carries no pending
synthetic writes or sessions. Never point the pilot service at the test
database, and never point a synthetic environment at the pilot database.
The pilot starts with an **empty history**; only genuine observations
entered by the intended users belong on the real profile.

**Pilot first-login smoke (intended owner only):**

1. `GET /api/health` returns `200` through the public HTTPS origin, and the
   listening-socket evidence from §1 (loopback-only) is recorded.
2. The intended owner signs in on a phone browser — the pilot's first login
   is reserved for them; no synthetic account signs into the pilot.
3. Through the UI, create the first patient profile and confirm Today and
   Reports show an **empty history** ("No saved readings in this range" /
   no readings recorded) — the correct pilot starting state.
4. Sign out; reopen offline; confirm no readings or profile details are
   visible; sign back in as the owner.
5. Enter the first **genuine** observations only as part of the normal
   pilot walkthrough (checklist), not as throwaway smoke data. Synthetic
   smoke of entry/correction/retry/restart already happened on the
   disposable environment above.

## 11. Host recommendation from the assessment

The recommended host is the assessment's "Host A": it already runs a modern
Node runtime and a Caddy automatic-HTTPS setup, has the lowest incumbent
application memory footprint of the two, no failed units, the longest
observed uptime, and a week of local history showing at least ~470 MB RAM
available at all sample points. The other host ("Host B") has no Node
runtime installed and one heavier incumbent application, with marginally
more free RAM/disk today; it is a viable fallback if a runtime is installed
in a later approved step. With the build done off-host (§4), either host can
run the API plus static frontend for a single-family pilot; neither should
be asked to build on-host under load, and neither replaces the need to
revisit capacity before any wider use. Recorded A1 capacity checks showed
no availability for a larger free-tier shape since mid-November, so "wait
for a bigger free host" is not a plan.
