# Project Current Review — Elder Care Health Tracker

**Date:** 8 December 2026
**Reviewed by:** OpenCode (technical review) — for review by Mecsy and Oracle Mai
**Repository state:** single commit `6dc76929` ("Initial commit through Cline Kanban"), clean working tree, no remote
**Review type:** static code review + live end-to-end run (Vite dev server + mock backend + headless Chromium)

---

## 1. Executive Summary

This is a working **prototype/demo skeleton**, not a usable product yet. The UI renders, the mock backend runs, and most screens render correctly, but **no user can log in through the UI**, **today's health readings are invisible in the dashboard and reports**, and the backend has **no authentication enforcement at all**.

The codebase is small (~2,700 source lines across 48 project files) and reasonably organised. The main risks are correctness of the auth contract, date-range filtering, and the fact that this is health data handled with mock-grade security.

**Verdict:** good foundation and clear visual direction; blocked as an end-to-end app; unsuitable for real health data in its current form.

---

## 2. What the Project Is (as written vs. inferred)

### Written intent (only source: `README.md`)
- An **elder-care health tracker**: elderly users log daily vitals — blood pressure, glucose, sleep, meals/appetite, notes.
- It generates **doctor-friendly reports** showing trends over time.
- Central metaphor: a **"bank statement" for health data** — a record a doctor can scan quickly during an appointment.
- Stated goals: daily monitoring, trend analysis, doctor integration, caregiver support.

### Inferred product understanding (not confirmed anywhere)
- **Primary user:** an elderly person (65+) self-tracking for a few minutes a day, likely on a phone, possibly with low digital confidence and vision/dexterity constraints.
- **Secondary users:** a doctor reading a short trend report; a family caregiver assisting or monitoring.
- **Core value:** replace memory, paper logs and scattered device readings with one trustworthy record plus a report that makes a short appointment more useful. The differentiator is the *report*, not data entry.
- **Implied constraints:** elderly-first UX, offline tolerance, plain-language feedback, health-grade privacy.

### What does NOT exist
There is **no project directive/PRD, no personas document, no MVP scope, no success criteria, no non-goals, no compliance statement**, and no record of the Cline Kanban board that produced the initial commit. The remainder of `README.md` is a backend requirements document (schema, endpoints, security checklist) — every checklist item is unchecked.

---

## 3. Snapshot

| Item | State |
|---|---|
| Stack | React 18 + TypeScript 4.9, Vite 4, Tailwind 3, React Router 6, Recharts, React Query, lucide-react, react-hot-toast |
| Backend | Express mock server, in-memory data, JWT + bcrypt |
| Source size | 48 project files, ~2,678 lines |
| Build | `npm run build` passes |
| Lint | `npm run lint` passes with 0 warnings |
| Tests | None (no test framework, no test files) |
| Git | 1 commit, no remote, no `.gitignore` |
| Tracked files | 25,468 total — **25,420 are `node_modules`**, plus `dist/` and `.env` |
| Dependencies | 28 npm advisories: 1 critical, 16 high, 9 moderate, 2 low |

---

## 4. Verified Working

Tested live, with the frontend on `localhost:3000` and backend on `localhost:5001`:

- Backend boots; `/api/health`, `/api/auth/login`, vitals CRUD and reports endpoints respond.
- Backend login with `test@example.com` / `password` returns `200` with `{token, user}`.
- With a session manually seeded into localStorage, these screens render and work:
  - **Dashboard** — greeting, quick actions, recent-vitals section, weekly calendar card.
  - **Track Vitals** — tabs for BP/glucose/sleep/meal, client-side validation, save, success toast, redirect.
  - **Reports** — range selector (7/30/90 days/custom), three Recharts charts, doctor-share section.
  - **Settings** — profile fields, notification toggles, logout.
- Adding a BP reading through the form succeeds (POST 200, toast, redirect).

---

## 5. Blocking Defects (reproduced)

### 5.1 Login and registration can never succeed in the UI — **critical**
`AuthContext.tsx` requires `response.success && response.token`, but the backend returns only `{ token, user }` (no `success` field). Every valid login is treated as a failure.

**Evidence:** POST `/api/auth/login` returned **200**; the UI showed *"Invalid email or password"*; URL stayed `/login`. Registration has the identical check against a backend response with no `success` field.

**Impact:** the app is unusable end-to-end without manually seeding localStorage.

### 5.2 Today's entries never appear in dashboard or reports — **high**
The frontend sends `endDate` as `YYYY-MM-DD` (midnight). The backend filters with `vital.date <= new Date(endDate)`, so anything recorded after midnight on the end date is excluded.

**Evidence:** recorded 118/76 today → dashboard showed "No recent vitals"; report charts rendered empty; a direct 7-day API query returned 0 rows.

**Impact:** the core loop (record today → see it → report it to a doctor) is broken.

### 5.3 Register link leads to a blank page
`Login.tsx` navigates to `/register`, but no route or page exists. React Router logs `No routes matched location "/register"` and the content area is empty. `register()` exists in the auth context and the backend.

### 5.4 Backend does not authenticate any request — **critical for health data**
There is no JWT middleware anywhere. `GET /api/vitals/:userId` returns data with **no Authorization header**. `POST /api/vitals` trusts `userId` from the request body. `PUT`/`DELETE` do not check ownership.

**Evidence:** `curl http://localhost:5001/api/vitals/1` returned user 1's records unauthenticated.

### 5.5 Seeded demo data is from November 2023
Any "recent" view is empty on a fresh demo even after 5.2 is fixed. Demo seed data should be relative to the current date.

---

## 6. Placeholder / Dead UI

| Area | Issue |
|---|---|
| Reports | "Export Data", "Generate PDF Report", "Email Report", "Print Report" have no handlers |
| Settings | "Save Changes" is an `alert()`; profile edits don't persist; notification toggles don't persist |
| Dashboard | "This Week" calendar is hard-coded (15–21, Wednesday highlighted); "Good morning" is static |
| Routes | No route guards; `/settings` is reachable logged out; protected pages show a "Please Log In" card instead of redirecting |
| Registration | No registration screen despite API + context method |

---

## 7. Architecture & Data Layer

- **Two competing API layers.** `utils/apiClient.ts` provides token state, 401 handling and a request wrapper, but `apiClient.request()` is never called. Its header merge is also wrong (`...options` after `headers` overwrites computed headers). `services/api.ts` does raw `fetch` and reads localStorage on every call. `AuthContext` primes the unused client; the used one ignores it.
- **React Query is configured but unused.** `QueryClientProvider` is mounted; no `useQuery`/`useMutation` exists. All fetching is `useEffect` + `useState`, with duplicated loading/error logic per page.
- **Offline-first is partial and unsafe for shared devices.** No service worker/PWA, so the app cannot load offline. Server data is never cached locally. `removeLocalVital()` and `clearLocalData()` are never called — synced entries remain in localStorage indefinitely, and **logout does not clear health data**, which is a privacy problem on caregiver/shared devices.
- **Dead code:** `services/syncService.ts`, `AccessibleSelect`, `AccessibleDatePicker`, `LargeButton`, `LargeInput` are never imported. `removeLocalVital`, `clearLocalData`, `SyncService` are unused. 13 debug `console.log` calls remain in `src`.
- **Port inconsistency:** code fallbacks use `5000`; backend and `.env` use `5001`; `backend/README.md` documents `5000`. Works only while `.env` is present.
- **No server-side validation.** The backend stores whatever is posted; validation lives only in the browser.
- **In-memory backend.** All users/vitals are lost on restart.

---

## 8. Security, Privacy & Compliance

Current state is mock-grade. For a health application, this is the largest gap between README ambition and reality.

- No authentication/authorization enforcement on the API (see 5.4).
- Hard-coded JWT secret; fixed 24h expiry with no refresh flow.
- Password hashing present (bcrypt), but test users share the same known password hash.
- No rate limiting, no input sanitization, no audit log, no data-retention policy.
- JWT and health data stored unencrypted in localStorage.
- No HTTPS/TLS concerns addressed (local dev only).
- README claims/requires HIPAA-grade handling; none of it is implemented.
- `.env` is committed (currently only `VITE_API_URL`, but the pattern is unsafe).
- 28 npm advisories (1 critical, 16 high) in an outdated toolchain.

**Compliance depends on market (HIPAA / UK GDPR / NDPR, etc.) — this has not been decided.**

---

## 9. Accessibility / UX for Older Adults

The app is aimed at elderly users, but:

- Bottom navigation labels are 12 px (`text-xs`).
- BP inputs have visual labels but no `htmlFor`/`id` association (the email/password fields do; the vitals fields don't).
- Tabs are plain buttons without ARIA tab roles.
- Toggles lack `role="switch"` / `aria-pressed`.
- No large-font or high-contrast mode, no reduced-motion consideration.
- Built-for-purpose large-touch components (`LargeButton`, `LargeInput`, etc.) exist but are unused.
- All API failures surface as the same generic message; network errors are indistinguishable from bad credentials.
- No localization/i18n.

---

## 10. Undecided Questions (need a directive)

1. **Real product or demo/portfolio piece?** Determines the security bar.
2. **Market and compliance regime** — HIPAA, UK GDPR, NDPR, other?
3. **Account and sharing model** — patient-only, caregiver access, doctor links, clinic-managed?
4. **Doctor deliverable** — PDF, printout, emailed link, portal?
5. **MVP vital set** — BP/glucose/sleep/meals only, or medication, weight, falls, mood?
6. **Backend direction** — keep mock, or move to a real database (Supabase/Postgres implied but unconfirmed)?
7. **Platform and device assumptions** — phone-first? shared device? caregiver-operated?
8. **Language/localization.**

---

## 11. Recommended Sequence

**Immediate (unblocks the demo):**
1. Fix the auth response contract (or drop the `success` check).
2. Make report/dashboard end dates inclusive (end-of-day on the server or full ISO timestamp from the client).
3. Add the `/register` page + route, or remove the link.
4. Refresh demo seed data relative to today.

**Before any real data:**
5. Add JWT middleware; derive `userId` from the token; enforce ownership on reads/writes.
6. Add server-side input validation and rate limiting.
7. Clear local health data on logout; define retention.
8. Decide and document the compliance stance.

**Cleanup:**
9. Add `.gitignore`; untrack `node_modules`, `dist`, `.env`.
10. Consolidate on one API layer; remove dead code and debug logs.
11. Add tests (Vitest + supertest) for auth and date-range behaviour.
12. Replace or hide placeholder export/share buttons.
13. Add route guards and proper elderly-first accessibility.

---

## 12. How This Review Was Produced

- `npm run build`, `npm run lint` (both pass).
- Backend started on 5001; endpoint checks with `curl`.
- Frontend started with Vite on 3000; headless Chromium (Playwright) exercised login, dashboard, vitals submission, reports and settings.
- Logged-in views tested by seeding a valid API token into localStorage, since the UI login path is broken.
- No secret values were printed or recorded during review.

## 13. Repository & Archive Note (added after review)

- Target GitHub repository: `Alimecsy/Health-Tracker-Trakipadi` (public, default branch `main`).
- It previously held a separate, two-file **health-bridge** service (Express + Supabase + Telegram integration; tables `person`, `conversation_state`, `daily_check`; env vars `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `TELEGRAM_BOT_TOKEN`, `BRIDGE_SECRET`). It has been preserved on branch **`archive/health-bridge-2025-10-12`** (commit `af843161`) and is no longer on `main`.
- `main` now contains this frontend + mock backend project (45 tracked files). Local hygiene: `.gitignore` added; `node_modules`, `dist` and `.env` untracked.
- Caveat: the original local initial commit still contains `node_modules` in its history (~47 MB), so the repository remains larger than its working tree. A history rewrite is optional if size becomes a problem.
- The archived health-bridge service looks like a real Supabase/Telegram backend and may be the intended production backend; it should be reviewed before being discarded or merged.

---

**Reviewer note for Oracle Mai:** the two highest-signal questions are (a) whether this is a real product (security bar) and (b) whether "today" must appear immediately in the core loop. Both change priorities more than any code detail in this document.
