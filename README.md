# Elder Care Health Tracker

A home health tracker for one older adult and the people trusted to help record and review their readings. The pilot keeps blood pressure, glucose, temperature and sleep-quality readings in Neon Postgres, and scopes every reading to both a patient profile and the account that entered it.

## Stage 1 scope

- Normal account sign-in, with server-side sessions and no self-registration. First-time invitees are provisioned by the pilot operator after independent email verification.
- A patient profile is separate from the login account.
- Profile membership controls access: `owner`, `recorder` or `viewer`.
- Every reading records the patient profile, the author account and the measurement time.
- Readings are validated on the server and stored as individual rows; missing values are stored as `NULL`, never zero.
- Cached readings and queued offline writes are scoped to the account and profile. Queued writes are only uploaded after the current membership role is re-checked.

Not included yet: email delivery of invitations, password reset, server-generated PDF files (use the report's **Print report** button to print or save as PDF from the browser) and production deployment. Those belong to later issues.

## Data model

| Table | Purpose |
| --- | --- |
| `accounts` | One login per person: email, password hash, display name. |
| `auth_sessions` | Hashed bearer tokens with an expiry and revocation time. |
| `patient_profiles` | The person whose readings are being tracked. |
| `profile_memberships` | Which account may access which profile, and with what role. |
| `profile_invitations` | Single-use, expiring, email-bound invitations. |
| `observations` | One measurement per row; belongs to `profile_id` and records `author_account_id`. |
| `schema_migrations` | Applied migration filenames; created and maintained by the migration runner. |

Roles:

- **Owner** manages readings, members and invitations, and can correct any entry.
- **Recorder** can add readings and correct or delete their own entries.
- **Viewer** can read readings and reports only.

Membership is checked on every request, so revoking a member takes effect on their next request even if their login session remains valid.

## Inviting and managing access

The profile owner manages access from **Settings**:

- Invite a person by email and choose the default **Viewer** role or **Recorder**.
- The one-time invitation code is displayed once so the owner can pass it on directly. Email delivery is not enabled in the pilot.
- Cancel an outstanding invitation, change a member between viewer and recorder, or remove a member. Removing access leaves that person's login intact.
- An expired invitation is replaced when the owner invites the same email again; the old code stays unusable.

Invitations are single-use, expire after seven days and only work for the invited email address. Acceptance requires the signed-in account email to match. A person can accept an invitation even if they already own or belong to another profile; the profile switcher keeps the memberships separate. After joining, the new profile becomes active.

Viewers and recorders see their current role and a read-only explanation in Settings, but no member or invitation controls. If access is revoked or a role is downgraded while a session is open, the client re-reads memberships, clears the affected profile's cached readings and returns to a valid profile.

If the owner removes access between invitation acceptance and the follow-up membership refresh, the successful refresh wins: the joined profile is not re-added, cached readings for it are purged, a remaining valid profile is selected (or none), and the join form explains that access changed. Only a transient refresh failure keeps the accepted profile visible.

## First-time invitees

The pilot has no self-registration. An owner can invite any email address, but a new identity is created only by the pilot operator after independent email verification:

1. The owner creates the invitation in Settings and shares the single-use code through the agreed channel.
2. Before provisioning, the operator independently confirms that the recipient controls the invited email address, for example through a reply from that mailbox or an agreed video call. **The owner-shared invitation code is not proof of email ownership.**
3. From `backend`, with an outstanding invitation for that exact address:

   ```bash
   PROVISION_PASSWORD='<unique temporary password, at least 12 characters>' \
     npm run provision:account -- \
     --email new@example.test \
     --name "New Person" \
     --confirm-email-verified
   ```

   The command refuses an email with no usable invitation, an existing account, or a missing `--confirm-email-verified` attestation. It creates a verified login only: no patient profile, no membership. It never prints the password.
4. Share the password with the verified recipient through a separate secure channel. They sign in, accept the owner's invitation, and start with only the shared profile as Viewer or Recorder.

The operator's `--confirm-email-verified` attestation is the independent verification step; the owner cannot provision an account by sharing an invitation code.

## Setup

### 1. Database

Create a Neon project (or any Postgres 14+ database) and a database for the app. Keep the connection string server-side; it is never exposed through Vite.

### 2. Backend configuration

```bash
cd backend
cp .env.example .env
```

Fill in `.env`:

```dotenv
NODE_ENV=development
PORT=5001
APP_ORIGIN=http://localhost:3000
DATABASE_URL=postgresql://USER:PASSWORD@HOST/DATABASE?sslmode=require
SESSION_SECRET=<at least 32 random characters: openssl rand -hex 32>
SESSION_TTL_HOURS=24
SEED_PASSWORD=<a development-only password>
```

Install dependencies and create the schema:

```bash
cd backend
npm install
npm run migrate
npm run seed
```

`npm run migrate` applies every file in `backend/migrations` once, in order, inside `schema_migrations`. `npm run seed` creates synthetic pilot accounts and readings and is safe to run repeatedly. Never run the seed against data belonging to real people.

### 3. Frontend

```bash
# from the repository root
cp .env.example .env
npm install
npm run dev
```

The client runs at `http://localhost:3000` and calls `VITE_API_URL` (default `http://localhost:5001/api`). Run the API separately with `cd backend && npm run dev`.

### 4. Synthetic pilot accounts

`npm run seed` creates four verified accounts. Their password is `SEED_PASSWORD` from `backend/.env` and is not printed to the terminal.

| Account | Role on "Margaret Example" |
| --- | --- |
| `owner@example.test` | Owner |
| `recorder@example.test` | Recorder |
| `viewer@example.test` | Viewer |
| `outsider@example.test` | Owner of a separate "Tom Example" profile; no access to Margaret |

These are fixtures for development and tests only.

## Tests

Create a **separate** test database and copy the test configuration:

```bash
cd backend
cp .env.test.example .env.test
# set TEST_DATABASE_URL to a dedicated test database whose name ends in _test
npm test
```

The test configuration is deliberately separate from the app configuration:

- `NODE_ENV=test` requires `TEST_DATABASE_URL`; the ordinary `DATABASE_URL` is never used for tests.
- The test database name must clearly identify it as disposable (for example `health_tracker_test`).
- Startup aborts before any destructive SQL if `TEST_DATABASE_URL` is missing, points at the app database, or does not match the reset target.

The suite resets that test database before running, then covers sign-in, persistence in Postgres, two-account isolation, viewer/recorder/owner permissions, the complete invitation workflow, revocation and repeatable setup from a clean database. Invitation coverage includes multiple members on one profile, operator provisioning of a previously unknown invitee who joins only the shared profile, a viewer who keeps a private profile, recorder author identity and self-correction, owner correction, promotion and downgrade, removal, cancellation, duplicate acceptance, expiry, replacement of an expired code, forwarded codes and owner-only endpoints. The configuration guard itself has a non-destructive test in `backend/test/config-safety.test.js`.

`npm run db:reset` refuses to drop a non-test database unless `ALLOW_DB_RESET=1` is set. Never point `.env.test` at a database holding real data.

Frontend regression tests run from the repository root:

```bash
npm test
```

They cover profile-bound drafts, durable offline saves, membership refresh, invitation acceptance (including forwarded, expired and immediately-revoked access), owner invitation/member controls, delayed cross-profile responses, viewer read-only Settings, revoked-membership cleanup, pending/confirmed reconciliation, and the dated health report (fixture A rising blood pressure, fixture B low sleep with a missing day, glucose contexts, gap blocks, correction agreement, unsaved-reading exclusion, viewer access, paginated 504-row/tied-timestamp/waking-date retrieval, incomplete-load refusal, partial-cache unavailability offline and on network failure, and shared-date chart alignment).

The backend suite also seeds 504 tied blood-pressure readings across 126 days plus a waking-date sleep entry to exercise cursor pagination, then checks the complete report summary and row set.

## API summary

All profile routes require `Authorization: Bearer <session token>`.

| Method | Route | Access |
| --- | --- | --- |
| `POST` | `/api/auth/login` | Public |
| `POST` | `/api/auth/logout` | Signed in |
| `GET` | `/api/auth/me` | Signed in |
| `GET` | `/api/profiles` | Signed in; own memberships |
| `POST` | `/api/profiles` | Signed in; creates an owned profile |
| `GET` | `/api/profiles/:profileId/observations` | Any member |
| `GET` | `/api/profiles/:profileId/observations/:id` | Any member |
| `POST` | `/api/profiles/:profileId/observations` | Owner or recorder |
| `PUT` / `DELETE` | `/api/profiles/:profileId/observations/:id` | Owner, or recorder for their own entry |
| `GET` | `/api/profiles/:profileId/reports` | Any member |
| `GET` | `/api/profiles/:profileId/members` | Owner |
| `POST` | `/api/profiles/:profileId/members/invitations` | Owner; returns a one-time token |
| `DELETE` | `/api/profiles/:profileId/members/invitations/:id` | Owner |
| `PATCH` / `DELETE` | `/api/profiles/:profileId/members/:accountId` | Owner |
| `POST` | `/api/invitations/accept` | Signed in; invited email only |

First-time accounts are created by the operator provisioning command, not by an API route. There is no self-registration endpoint.

Date filters accept `startDate` and `endDate` as `YYYY-MM-DD` or ISO timestamps. A date-only filter means that calendar day in `Africa/Lagos`. The client sends exact `Africa/Lagos` day boundaries so a late-evening reading stays on its local date. Sleep observations are filtered by `wakingDate`; every other kind is filtered by `measuredAt`.

`GET /api/profiles/:profileId/observations` is paginated. It returns `observations` plus `pagination: { limit, hasMore, nextCursor }`; `limit` defaults to and is capped at 500. Pages are ordered newest first by measured time, creation time and id, and `cursor` continues from that exact tuple so rows sharing a timestamp cannot duplicate or vanish at a page boundary. A malformed `cursor` or out-of-range `limit` returns `400`. The report endpoint uses the same pagination internally until the whole range is loaded, so its summary and observations are never truncated at 500 rows.

Sleep observations carry a `wakingDate` (`YYYY-MM-DD`) for the morning the night belongs to, separate from `measuredAt`, the moment the entry was captured. Glucose observations carry `glucoseMealContext` as `fasting`, `has_eaten`, or `null` for unknown; fasting is never inferred from the clock.

## Health report

**Reports** turns the selected patient's saved readings into a dated, doctor-readable record and a set of trend charts. The patient's name is shown on screen and in print, and switching patient clears the previous patient's results before new ones load.

- Choose the last 7, 30 or 90 days, or a custom range of up to 366 days. The whole end date is included using exact `Africa/Lagos` day boundaries.
- A report or printout is only produced after the complete selected range loads from the server. The client follows every pagination page; if any page is missing metadata, repeats a cursor or fails mid-load, the partial rows are discarded and **Report unavailable** is shown. Those dates are labelled unavailable, not confirmed days without readings, and **Print report** stays disabled.
- Offline, or when the network request fails, the report does not fall back to cached history. The cache may hold only the last week loaded by Today, which would make saved server readings outside that week look like empty days. Cached readings remain available on Today, but reports require a successful full-range server load.
- Only readings saved on the server are included. Readings still waiting to sync or refused by the server stay on Today and are not shown as saved history; when any are present the report says how many were excluded.
- The dated record lists every calendar day in the range, newest first. Days with no reading are shown as one explicit gap block (consecutive empty days are folded), never as zero. Multiple readings on the same day stay as separate rows with their own exact local time, author and values.
- Sleep is filed under its waking date and the row also spells out the waking date and entry time. Glucose rows always show the reported context: **Fasting (reported)**, **Has eaten** or **Context unknown**; fasting is never inferred from the time of day.
- Charts plot each kind with its own unit and scale on one shared `Africa/Lagos` calendar day axis, with identical left and right plotting bounds (including the space reserved for a pulse axis) so the same day lines up across charts on screen and in print. Days without a reading insert an all-null point at the day's position, breaking the line instead of joining across the gap or plotting a zero. Repeated readings on one day remain separate points within that day's slot, so they do not widen the day or shift later days. Tick labels use the same shared positions and are spaced so they do not collide on a narrow phone screen. Blood pressure and pulse share a chart but pulse uses a separate right-hand axis. A visible key beside that chart names the systolic, diastolic and pulse lines with matching colour swatches (the pulse entry appears only when pulse readings exist), so the printed chart is readable without hovering for a tooltip.
- The report describes observed values and dates only; it does not apply clinical thresholds or draw conclusions.
- **Print report** opens the browser's print dialog, where the page can also be saved as a PDF. It is enabled only for a complete loaded report. Print output hides the app header, bottom navigation, range controls and buttons, keeps the patient name, range and preparation time, and avoids breaking inside a reading card.

## Offline behaviour

Readings fetched from the server are cached per account and per profile for Today and offline viewing. A reading added while offline is queued with a client-generated id, shown as waiting to sync, and retried when the browser comes back online. A reading is only reported as queued after the device storage write succeeds; if storage refuses it, the form keeps its values for a retry. The report does not treat this partial cache as coverage: it requires the full selected range from the server and shows unavailable dates distinctly when it cannot load them.

A reading waiting to sync can be corrected in place; its client id is kept so the eventual upload stays idempotent. Every local correction increments a revision, and an upload may only acknowledge the revision that was submitted. A response that differs from the current draft — including one returned after a create committed but its response was lost — is reconciled against the current draft through a version-guarded update, so the correction is never silently discarded. If another device has made a newer edit, the correction stays visible as “Not saved” with a conflict explanation and explicit **Keep my change** / **Use saved version** choices; the server refuses a stale update rather than overwriting the newer edit. “Keep my change” is bound to the saved version shown when the conflict appeared: if the saved row changes again before the choice, no update is sent, the conflict refreshes to the newer saved copy, and the user must choose again against it (unless the newest saved copy already matches the local correction, which is simply confirmed). Corrections store an optimistic `version`, and `PUT` accepts an optional `expectedVersion` query parameter that returns `409 observation_conflict` when the row has changed. If an upload is refused, the reading stays on Today as “Not saved” with its entered values and the reason, plus Retry and Discard controls. A saved reading can only be corrected while online.

Before uploading, the client fetches the current profile list. Every successful refresh is applied, including an empty list, and cached readings for revoked profiles are purged. Writes for a profile the account can no longer record to are blocked rather than silently reassigned. Confirmed readings replace their local pending copy by `clientObservationId`, and a response for a different patient or author is never applied, so reconnecting cannot leave a duplicate or rewrite someone else’s entry.
