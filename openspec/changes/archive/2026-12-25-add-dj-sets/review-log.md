# Review log: add-dj-sets

- BASE: eaac8284320606f4928a1be03af1316d346cbcc9 (main plus the fix from `fix/phone-library-playback`, not merged on its own yet; `add-auto-mix` has the same base)
- Branch: feat/add-dj-sets
- Status: done

## Round 1 (2026-12-25)

- Implementer: 5503f96..f84a312, sections 1 to 6; Rust 321 pass, frontend 396 of 397 after the rebase (B1)
- Reviewed: eaac828..c0a98b2

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| B1 | tests | Blocking | src/screens/sets/positions.ts, positions.test.ts, README "On the phone" | Code, test and README sentence about Sort taking over the queue's audio element are obsolete since the new base gives the queue its own; the test fails | fixed (c0a98b2) |
| S1/P2 | both | Blocking | SetRow.tsx, SetsPage.tsx | Any save closes the form that is open on another set; typed text is lost | fixed (e84bd04) |
| P5 | spec | Blocking | README.md | Space, ⌘←/⌘→ and undo of ratings on Sets are not documented | fixed (e84bd04) |
| P7-P9 | spec | Blocking | tasks.md | "Switch to Electronic", two notes and the phone's hidden buttons had neither test nor manual check | fixed (added to 7.1 and 7.5) |
| S2 | standards | P1 | libraryActions.ts `saveSet` | A save without a new name rewrites the playing file, but the player isn't reloaded | fixed (e84bd04) |
| S3 | standards | P1 | SetsPage.tsx, `addSets` | No busy state: a second pick during a copy adds the files twice | fixed (e84bd04) |
| S4 | standards | P1 | libraryActions.ts, NowPlaying.tsx | Library and shell import from `src/screens/sets/` | fixed (e84bd04) |
| S5 | standards | P1 | positions.ts, cardPlan.ts, setViews.ts, libraryActions.ts | `01 Sets` and the year rule are written several times | fixed (e84bd04) |
| S7 | standards | P1 | libraryActions.ts `showPhoneChange` | Two `if (sorted)` in a row | fixed (e84bd04) |
| S8 | standards | P1 | TrackLines.tsx | A match directly in the library folder shows neither folder nor "Not in library" | rejected (it already shows "no genre folder", as Get music does; test added) |
| P1, P3 | spec | P1 | specs/dj-sets/spec.md | Spec wider than the filter; the phone's empty text missing | fixed (spec corrected) |
| P4, P6 | spec | P1 | README.md, AGENTS.md | Badge missing in the counters; three files missing in the table | fixed (e84bd04) |
| F1 | own | P2 | SetsPage.tsx | Text in an open form is lost when the filter hides its row or the screen changes | deferred (matters when someone types a long track list by hand instead of pasting it) |
| S6 | standards | P3 | useLibraryData.ts | `useSets` learns the open root from a ref named after duplicates | cosmetic |
| P10 | spec | P3 | sets.rs | Full or removed disk while adding is tested only in the shared copy code | cosmetic |

Security review: no findings.

Fix round 1: B1 (before the review). Fix round 2: S1/P2, P5, S2, S3, S4, S5, S7, S8, P4, P6

Decisions:
- Built in the worktree `cratekeeper-add-dj-sets` from `main`, without `add-auto-mix`: the user asked for a separate worktree while auto mix is still in progress. Proposal, design and tasks adjusted. Both change `player.ts`, `queue.ts` and `NowPlaying.tsx`; whichever is merged second resolves the overlap.
- `revert_move` now uses `is_taken`: without it, undoing a rename that changed only upper and lower case was refused. Existing bug, needed for filing.
- The form pre-fills event, style and who played from the file's tags, not only date and name: an empty field removes its tag, and undone filings must bring the details back. Design adjusted.
- A set renamed while it plays goes on from its new path at the same place: the plan didn't say, and playback would break off.
- The waveform of a 4-hour set takes 65 s to compute (task 4.4, over the 10 s limit). Design wanted to ask the user; the run is autonomous, so: finished overviews of files over 50 MB are kept in the app's cache folder. They can be recreated and no music file is involved. Added to spec, design and tasks (4.6).
- Track list lines are also split at long dashes: pasted lists often have them, and such lines would never match. Added to spec, design and tasks (6.0).
- Rebased from `main` onto eaac828 before the review: on `main`, playing from a list on the phone stops at once, so sets couldn't be heard there. `add-auto-mix` builds on the same commit. The conflict in `player.ts` was resolved by keeping the fix's `loaded()` and section 4's start position and rename.

## Round 2 (2026-12-25)

- Implementer: e84bd04, tasks 33/39 (6 manual checks open), checks pass: frontend 403, Rust 321
- Reviewed: 853a8fe..e84bd04

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| P11 | spec | Blocking | tasks.md | "Adding…" and the disabled button have neither test nor manual check | fixed (added to 7.1) |
| S9/P12 | both | P1 | libraryActions.ts `saveSet` | Details saved but move failed: the playing file was replaced and the player isn't reloaded | fixed (53e6ffa) |

Security review: no findings.

Fix round 3: S9/P12

Decisions: none

## Round 3 (2026-12-25)

- Implementer: 53e6ffa, tasks 33/39 (6 manual checks open), frontend 405, Rust 321
- Reviewed: 53e6ffa. Security and spec: no findings.

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| S10 | standards | P3 | libraryActions.ts `saveSet` | After "details saved, not moved" the bar keeps the old name until the set is played again | cosmetic |
| T1 | checks | P2 | src-tauri/src/phone/mod.rs `turning_off_with_all_connections_taken…` | Existing test, untouched here, fails now and then when everything runs side by side; 8 of 8 passes alone | deferred (matters when CI reports it) |

Fix round: none

Decisions:
- `add-auto-mix` was merged into `main` during this run (#13), with the phone playback fix in it: this change is rebased onto that `main` and makes start positions, renames and remembered positions work with its decks.

## After the rebase onto 94c840b (2026-12-25)

- Conflicts in README.md, player.ts, player.test.ts, queue.ts and NowPlaying.tsx resolved by hand; the merged player code was reviewed (standards).

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| M1 | standards | Blocking | positions.ts `playFrom` | A click on a track list line plays the set but leaves a hidden bar hidden | fixed (in the feature commit, with a test) |

Decisions:
- A set always plays on the audio element (`length: Infinity`), never on a deck of auto mix: hours of decoded audio would need gigabytes. Library tracks blend as before.
- `openspec validate --all --strict` fails for `library-player` (two long requirements), which is the same on `main`; left as it is.
