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
- **API:** the Express backend (`backend/server.js`) listening on loopback
  only, proxied at `/api/` by the reverse proxy on the same HTTPS origin.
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
| `DATABASE_URL` | Pilot database connection string (pooled endpoint for the API). The startup check fails fast if it is missing. |
| `SESSION_SECRET` | At least 32 random characters. Startup refuses to boot without it. Changing it invalidates nothing server-side (sessions are database rows), but generate it once and keep it stable. |
| `SESSION_TTL_HOURS` | Optional; default `24`. |
| `APP_ORIGIN` | The exact public `https://` origin of the pilot site, no trailing path. Used as the single allowed CORS origin. |
| `PORT` | Loopback port for the API (unused loopback ports only; bind stays on the host, the proxy is the only entry point). |
| `NODE_ENV` | `production`. |

Frontend build-time configuration:

| Variable | Pilot value / rule |
| --- | --- |
| `VITE_API_URL` | **`/api`** (same-origin relative path). This is baked into the bundle at build time. If it is unset, the bundle defaults to `http://localhost:5001/api`, which phones cannot reach — the build check in §4 must confirm the built assets contain no `localhost:5001` reference. |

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
3. Package one release: `frontend dist/`, `backend/` (including
   `migrations/`), `package.json` files, and this runbook at
   `releases/<git-sha>/` on the host, owned by the service user.
4. Point the service at the release through a `current` symlink (see §7).
   Keep at least the previous release for rollback (§9).

Runtime prerequisites on the host: Node.js ≥ 20 (the recommended host already
runs a Node 22 runtime for another application; the API needs no npm at
runtime if dependencies are shipped pre-installed).

## 5. Database migrations

- Apply with `npm run migrate` from the release's `backend/` directory using
  the pilot `EnvironmentFile`. Migrations run in filename order inside
  per-file transactions under an advisory lock, and applied files are
  recorded in `schema_migrations`, so re-running is a no-op.
- Current set: accounts/sessions, profiles/memberships, invitations,
  observations, observation context (explicit waking date and reported
  glucose context), and the optimistic row `version` used by conflict
  resolution.
- Before the first migration against the pilot database, take the backup in
  §8. Migrations `0005`–`0006` are additive (nullable/defaulted columns), so
  the previous code release can still run against a migrated database —
  that is what makes code-only rollback (§9) safe.
- **Never** run `npm run db:reset` on the pilot database.

## 6. First owner on an empty database — open decision (blocker)

There is currently **no supported production bootstrap path** for the first
account on an empty pilot database:

- There is no registration endpoint, by design (pilot accounts are created
  by an operator).
- `npm run provision:account` creates an invited account, but it refuses to
  run unless an outstanding invitation already exists for that email — which
  cannot exist before the first owner exists.
- `npm run seed` can create accounts on an empty database, but only the
  fixed synthetic development fixtures. It must not be used for the pilot.

Safe path proposed for review (not yet implemented): a small reviewed
operator script, modelled on `provision:account`, that creates exactly one
verified account and refuses to run if any account already exists. The
password is supplied through an interactive hidden prompt
(`read -s`-style input exported to the provisioning variable for that one
command, never typed as a command-line argument, never echoed), the operator
confirms the email out-of-band first, and afterwards the new owner signs in
and creates the first patient profile through the normal UI, becoming its
owner. Until that script (or an owner-approved equivalent) is reviewed and
merged, deployment should not proceed past database creation.

Do not improvise around this with hand-written SQL password hashes.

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
ports are loopback-only. The pilot API uses a free loopback port; the static
frontend is served by the proxy from the release directory with a
single-page-app fallback to `index.html`, and `/api/` is proxied to the
loopback API. Add the site block, validate the proxy configuration, then
reload — never restart unrelated services for this.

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

`MemoryMax` caps the API well above its observed pilot-sized working set so
a leak or spike cannot starve the host's other applications; the database
connection pool is capped at 10 in code.

### Restart behaviour (verified in code)

- API restart: sessions live in the database, so signed-in phones stay
  signed in; the next request simply reconnects. Verify with the smoke
  checks in §10.
- Sign-out: the server revokes the session row and the client clears its
  cached readings, token, and active-profile selection. Reopening the app
  offline after sign-out must show the sign-in screen only (pilot checklist
  verifies this on a real phone).
- Host restart: the service starts on boot (`WantedBy=multi-user.target`);
  the proxy is already configured to start on the host.

## 8. Backup and isolated restore

Backup (before migrations, and on a schedule decided by the owner):

- Neon point-in-time recovery / a pre-change branch on the pilot project is
  the primary safety net; additionally take a logical dump
  (`pg_dump` custom format) to encrypted storage off the host. Database
  credentials are referenced by variable name only in commands run from the
  service environment.

Isolated restore (rehearsal procedure; to be executed as its own reviewed
step against a scratch target, never against the pilot database):

1. Create a throwaway database/branch from the backup.
2. Restore with `pg_restore --clean --if-exists` using that target's
   connection string.
3. Run `npm run migrate` against the restored target (no-op if the dump
   already includes `schema_migrations`).
4. Point a staging API instance at the restored target via its environment
   and smoke-test sign-in and reading history with synthetic accounts only.
5. Delete the throwaway target when the rehearsal is signed off.

Local evidence available today: every backend test run rebuilds the
disposable test database from these exact migrations and reseeds it
(44/44 passing), and the reset guard refuses non-disposable targets. The
pilot restore itself has **not** been executed yet and remains part of the
deployment-step checklist.

## 9. Rollback

1. Repoint the `current` symlink to the previous release directory.
2. Restart the service (`systemctl restart <service>`).
3. Smoke-test `/api/health` and sign-in.

Migrations are forward-only; there are no down-migrations and the pilot
database is never reset. Code rollback after `0005`/`0006` is safe because
the columns are nullable/defaulted and older code simply does not read
them. If a migration itself fails, its transaction rolls back and the
previous release remains the running one.

## 10. Deployment smoke checks (synthetic data only)

1. `GET /api/health` returns `200` through the public HTTPS origin.
2. Sign in with a synthetic account on a phone browser; record one reading
   of each kind; confirm it survives an API restart.
3. Open the report and print it; confirm the patient label, chart key, and
   dated record print legibly (§ pilot checklist).
4. Sign out; reopen offline; confirm no readings are visible.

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
