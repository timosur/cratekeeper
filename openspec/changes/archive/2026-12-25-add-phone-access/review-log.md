# Review log: add-phone-access

- BASE: 219f9c6f11379c000e8bbb7ff63258f8df8e3c09
- Branch: feat/add-phone-access
- Status: done

## Round 1 (2026-12-25)

- Implementer: sections 2–6: f8fb30e, 45d05ef, 56affe9, 7c14ab0, 31e577d; `npm run check` passes (151 frontend, 147 Rust tests, ffmpeg present); open tasks are manual checks only
- Reviewed: BASE...31e577d by standards, spec and security reviewers

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| X1 | Security | Blocking | phone/mod.rs:101 | Unpaired devices can hold unlimited idle connections and exhaust the app's file descriptors (verified, confidence 9) | fixed (e97625b) |
| C1 | Spec | Blocking | libraryActions.ts:73,112 | A move or trash that waits, then finishes after another track was selected, shifts selection and playback | fixed (e97625b) |
| C2 | Spec | Blocking | src/phone/session.ts:85 | "Can't be played" also shows for a dropped connection and stays after a retry | fixed (e97625b) |
| C3 | Spec | Blocking | src/library/phone.ts:47 | Address in Settings is outdated after a network change | fixed (e97625b) |
| C4 (S1) | Spec | Blocking | useLibraryData.ts:105 | A scan that was running overwrites a phone change | fixed (e97625b) |
| C5 (S3) | Spec | Blocking | phone/undo.rs:96 | Any error drops the rating step, not only a missing file | fixed (e97625b) |
| C6 | Spec | Blocking | phone/api.rs:49 | Overlapping library folders are refused on the Mac but not on the phone | fixed (e97625b) |
| C7 | Spec | Blocking | App.tsx:162, PhoneApp.tsx | Folder picked on the Mac and return to the page: wiring has no test or manual check | fixed (34af7eb, manual check 7.3) |
| S6 | Standards | Blocking | lib.rs:31 | Wiring in lib.rs, which only registers commands | fixed (e97625b) |
| S8 | Standards | Blocking | shared.css:123 | Class of a single screen in shared.css | fixed (e97625b) |
| S2 | Standards | P1 | libraryActions.ts:521,540 | Export result is lost after switching the library meanwhile | fixed (e97625b) |
| S4 | Standards | P1 | moves.rs:325 | Overwrite across disks whose source can't be removed is untested | fixed (e97625b) |
| S5 | Standards | P1 | moves.rs, tags.rs | Commands waiting for the lock block async workers | fixed (e97625b) |
| S7 | Standards | P1 | moves.rs:75 | Comment claims more than the lock covers | fixed (e97625b) |
| S9 | Standards | P1 | phone/api.rs:130 | An old list read can clear undo steps of a new folder | fixed (e97625b) |
| C8 | Spec | P1 | README.md:248 | Dev mode needs `npm run build` for the phone page | fixed (e97625b) |

Fix round: all of the above

Decisions:
- D1: Task 1.1 (try the unverified iPhone and VPN behavior first) needs the user's phone, and this run asks nothing. Moved to manual check 7.0, to be done before merging. Nothing in it can lose files; a failure would mean reworking the phone page.
- D2: "The window stays usable" during a long copy can't be shown by a test; added as manual check 7.7.
- D3: The user asked during the run for phone access to be on by default; proposal, spec, design and task 3.3 changed. They also asked whether pairing is needed: kept, with the reason explained to them, unless they decide otherwise.
- D4: Undo steps from a phone belong to the library folder they were made in; choosing another folder on the Mac drops them, so an undo can't write into the wrong folder. Since round 1's fix (S9) only a change under the new folder drops them, not a list read.
- D5: The server also needs `tokio` directly (listener only) and axum's `query` feature.
- D6: The phone waits 5 minutes for a change before it says it can't reach the Mac, because a copy to another disk may take that long; it never repeats the change.

## Round 2 (2026-12-25)

- Implementer: e97625b, tasks unchanged, `npm run check` passes (165 frontend, 158 Rust tests)
- Reviewed: 34af7eb...e97625b by standards, spec and security reviewers

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| R1 | Spec | Blocking | src/phone/session.ts:181 | After a short connection drop the player stays dead until the track changes | partly fixed (da6cb86), rest is T1 and T2 |
| R2 | Standards | P1 | libraryActions.ts:320 | Scan is repeated without limit while the phone sorts, also for changes to the other library | fixed (da6cb86) |
| R3 | Standards | P1 | libraryActions.ts:550 | Export message names the library twice after a switch, and toasts on screen where it did not before | fixed (da6cb86) |
| R4 | Spec | P1 | tasks.md section 7 | Wiring of address refresh, repeated scan and audio error has no test or manual check | fixed (manual checks 7.1, 7.4, 7.5) |
| R5 | Standards | P1 | phone/mod.rs:147 | Any accept error delays new connections by 1 s | fixed (da6cb86) |
| R6 | Spec | P1 | SettingsPage.tsx:20 | Address isn't updated while Settings stays open | fixed (da6cb86) |
| R7 | Spec | P1 | libraryActions.ts:17 | A move that finishes after switching library and back leaves the track listed | fixed (da6cb86) |
| R8 | Spec | P1 | design.md, README.md:129 | Undo steps belong to a folder: not documented | fixed (da6cb86) |

Fix round: R1–R3, R5–R8

Decisions:
- D7: Own accept loop on hyper instead of `axum::serve`, because that has no timeouts (X1). A stranger on the network can still take all 32 places and lock the phone out; the Mac app keeps working.

## Round 3 (2026-12-25)

- Implementer: da6cb86, `npm run check` passes (171 frontend, 159 Rust tests)
- Reviewed: 9f924fd...da6cb86 by standards, spec and security reviewers

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| T1 | Spec | Blocking | src/phone/session.ts:75 | A reload that fails before its metadata arrives has another error code, so a file that was playing is called unplayable | fixed (3ff12cb) |
| T2 | Spec | Blocking | src/phone/session.ts:74 | The place is lost if the list can't be read either: after "Try again" the track starts at 0:00 | fixed (3ff12cb) |
| T3 | Standards | P1 | src/phone/session.ts:77 | A later failure keeps the place of the first one | fixed (3ff12cb) |
| T4 | Spec | P1 | libraryActions.ts:17,128 | Move finishing during a folder scan, and delete on Library after a switch, leave the track listed | fixed (3ff12cb) |
| T5 | Spec | P1 | tasks.md 7.5 | Audio recovery not described precisely enough | fixed (7.5) |
| T6 | Standards | P1 | src/phone/session.ts:103 | Outdated comment | fixed (3ff12cb) |

Fix round: T1–T4, T6

Decisions:
- D8: Audio that stops loading is reloaded once by itself, then offers "Reload audio"; added to the spec as a scenario of "Listen on the phone".

## Round 4 (2026-12-25)

- Implementer: 3ff12cb, `npm run check` passes (178 frontend, 159 Rust tests)
- Reviewed: 5e1f0d9...3ff12cb by standards, spec and security reviewers

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| V1 | Spec | P2 | src/phone/PhoneApp.tsx:47 | If a tap or unlocking notices the drop before the audio does, the track stays paused at the right place | deferred (matters when connections drop often; a tap on play goes on) |
| V2 | Standards | P2 | libraryActions.ts:25 | Sort and undo on the Mac during a folder scan can hide the track until the next rescan | deferred (matters if scans get much slower) |
| V3 | Standards | P3 | libraryActions.ts:330 | `readWithPhoneChanges` also carries changes made on the Mac | cosmetic |

Fix round: none

Decisions: none

Final check: `npm run check` passes (178 frontend, 159 Rust tests, ffmpeg present).
