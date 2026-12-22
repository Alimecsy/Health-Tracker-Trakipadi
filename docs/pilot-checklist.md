# Phone pilot checklist — synthetic two-phone walkthrough (#4)

Purpose: prove the integrated Stage 1 criteria on real phones with
**synthetic accounts and synthetic readings only**, before any real patient
data is entered. Work through this with the owner present. Keep the
completed copy, screenshots, and device details offline — do not commit
them to this public repository.

**Environment rule (explicit target).** Every synthetic step in §§1–7 runs
only against an **isolated disposable environment**: the restored rehearsal
target from runbook §8 / an equivalent disposable deployment, served from a
**distinct origin** from the pilot and used in **clean browser profiles**
(fresh profiles with no pilot session or pending writes). Before switching
any device or browser between that environment and the pilot, sign out and
verify there are no pending synthetic writes or stored sessions carrying
over. Never switch the pilot service to a test database, never point a
synthetic environment at the pilot database, and never enter synthetic
readings on the pilot — it starts with an empty history, and only genuine
observations from the intended users belong on the real profile. The
pilot-facing checks are §5's sign-out behaviour (on the disposable
environment) plus the runbook §10 first-login steps with the intended
owner.

## 0. Before touching the phones — unit and device checks

The app stores and displays glucose in **mg/dL only** (no unit conversion)
and temperature in **°C only**.

**Owner-confirmed (2026-12-20): the intended glucose meter and thermometer
units match the current app — no conversion or unit changes are required.**
The checks below are therefore confirmations, not open questions; they must
still be observed on the phones during the walkthrough, and any discrepancy
found there stops real entry until the owner re-confirms.

- [ ] Glucose meter: confirm on the device (and on the phone entry screen)
      that values are in **mg/dL**. If the phone ever shows the number
      treated as mmol/L-scale (single digits), stop — that contradicts the
      confirmation above.
- [ ] Thermometer: confirm on the device and the phone entry screen that
      temperature is in **°C**.
- [ ] Note phone/browser models and OS versions for the findings log
      (offline copy only).

## 1. Accounts and roles (two phones)

- [ ] Phone 1 (owner account): sign in, create the synthetic patient profile.
- [ ] Phone 2 (second identity): accept the owner's invitation as **Viewer**.
  - Viewer sees Today, history, and reports; has **no** record/change
    controls.
  - Attempt to record anything as Viewer: must be impossible in the UI and
    refused by the server if forced.
- [ ] Invite a third synthetic identity as **Recorder** (second phone can
  re-login, or use a browser profile): recorder can add readings and correct
  **their own** entries only; correcting the owner's entry is refused.
- [ ] Owner can correct any entry (both phones show the correct author).

## 2. Recording each kind (phone-first, large controls)

- [ ] Blood pressure: upper/lower numbers (mmHg) + pulse (bpm) save as one
      reading with the correct local time.
- [ ] Glucose: unit shown as mg/dL; record three separate synthetic readings
      with context **Fasting (reported)**, **Has eaten**, and **Context
      unknown** (untouched control). Confirm fasting is never inferred from
      the clock.
- [ ] Temperature: value shown with °C.
- [ ] Sleep: answer "How was last night's sleep?" with each of the five
      labelled choices (1 very bad … 3 medium … 5 very good) across
      synthetic entries; confirm the **waking date** filing, including an
      entry made after midnight filed under that morning's date.
- [ ] Save **twice in one day** for the same kind; both readings remain.
- [ ] Correct a timestamp (delayed entry) and a value; Today shows the
      corrected numbers, units, local time, and author.
- [ ] Late-evening check (Africa/Lagos): a reading entered at 23:xx appears
      on that local date, not the next UTC date.

## 3. Offline queue, conflicts, and the duplicate-message check

- [ ] Airplane mode on Phone 1: save a reading → "Waiting to sync" with the
      entered values preserved. Correct it while still offline.
- [ ] Go online: it syncs **once** (one server row, corrected value) on both
      phones and in the report — no duplicate.
- [ ] Conflict: while Phone 1 has an unsynced correction, edit the saved
      version of that reading from Phone 2. On reconnect Phone 1 must show
      "Not saved" with both versions and **Keep my change / Use saved
      version** choices; nothing is overwritten silently.
- [ ] **Duplicate-message usability check (known from PR #8 review):** after
      a rejected resolution attempt, the same conflict message can appear
      twice on the card (status box + alert line). Confirm what each phone
      shows, whether it causes hesitation, and log it as a finding with a
      screenshot — decide with the owner whether it blocks pilot use.
- [ ] Also verify the newer protection: if the saved row changes *again*
      after the conflict is shown but before tapping "Keep my change", the
      first tap must refresh the shown saved version (not overwrite it);
      only a second explicit tap applies the local change.

## 4. Revocation mid-session

- [ ] While Phone 2 is signed in as Viewer/Recorder, the owner revokes (and
      separately, downgrades Recorder → Viewer) that membership.
- [ ] Phone 2's very next action is refused by the server; on refresh or
      access denial its views of the patient are cleared. It must not keep
      using stale permissions from the open session.
- [ ] Profile isolation: the same login (with its own private profile, if
      created) switching profiles never shows the other patient's readings
      under the wrong name; switching profiles on Phone 1 clears the
      previous patient's results from screen, and any pending write stays
      attached to its original patient.

## 5. Sign-out followed by offline reopen (disposable environment)

- [ ] Sign out on Phone 1. Confirm the sign-in screen.
- [ ] Enable airplane mode and reopen/reload the app: still the sign-in
      screen — **no** readings, reports, or profile names from the previous
      session are visible, and the old token no longer works if replayed.
- [ ] Sign back in: saved readings are present; any reading that was waiting
      to sync before sign-out is still queued against the correct patient
      (record exactly what happens here as a finding).

## 6. Persistence after restart

- [ ] Restart the API service (runbook §7). Phones stay signed in; readings,
      corrections, and reports are unchanged after re-login if needed.
- [ ] Record a reading, restart the API again, and confirm it is unchanged
      on both phones (data lives in the database, not process memory).
- [ ] Host reboot is **not** part of this pilot session: the host is shared
      with other applications, so any reboot happens only in a separately
      scheduled, separately approved maintenance window. If/when that window
      occurs, repeat the sign-in/history check afterwards and log it there
      — not as a pilot exit criterion.

## 7. Doctor-readable report on the phones

- [ ] Open Reports for ranges covering the synthetic entries: charts, dated
      record, and printout agree; the patient name appears on screen and on
      paper; ties (two readings at the same time) and the waking-date sleep
      entry are present in long ranges.
- [ ] Missing days show as breaks/gaps, never as zero readings.
- [ ] Print or save as PDF from each phone: confirm the systolic/diastolic/
      pulse chart key is visible in print (no tooltip on paper), text is
      legible, and no horizontal clipping occurs.
- [ ] Airplane mode: the report must say the range is **unavailable**
      (not "no readings") and printing must be unavailable until the full
      range loads.

## 8. Exit criteria and findings log

Pilot entry of real readings is a go only when: device units are confirmed
(§0), every box above passes or has an owner-accepted finding, and the
duplicate-message behaviour (§3) has been explicitly accepted or fixed. Log
findings offline as: date · step · phone/browser (generic) · expected ·
actual · screenshot reference. Deferred by design: meal details beyond the
three glucose contexts, exercise/alcohol/lifestyle correlation.
