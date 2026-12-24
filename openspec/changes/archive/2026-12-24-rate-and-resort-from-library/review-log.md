# Review log: rate-and-resort-from-library

- BASE: b1d734add151d09a810bf0997042d4c8a86525eb
- Branch: feat/rate-and-resort-from-library
- Status: done

## Round 1 (2026-12-24)

- Implementer: 27e677c, c4dd507, tasks 7/9 (open: manual checks 3.1, 3.2), checks: `npm run check` passes (frontend 43, Rust 56)
- Reviewed: b1d734a...c4dd507

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| F1 | Standards, Spec | Blocking | src/library/libraryActions.ts:279 | `undoLast` neither checks nor holds `ratingBusyRef`; undo and a move or rating of the same file can overlap and leave two copies | fixed (9c81eac) |
| F2 | Standards, Spec | Blocking | src/library/libraryActions.ts:137, 152 | Stars set (or undone) on Unrated don't reach `data.library` until it reloads; a Library rating before that stores the wrong previous stars for undo | fixed (9c81eac) |
| F3 | Spec | Blocking | src/library/libraryActions.test.ts:379 | Scenario "Rate a track without stars" has no test starting at 0 stars | fixed (9c81eac) |
| F4 | Standards | P1 | src/library/libraryActions.ts:33 | `deleteLibraryTrack` ignores `ratingBusyRef`; during a move to another disk the track can end up in trash and incoming | fixed (9c81eac) |
| F5 | Spec | P1 | src/shared/RatingStars.tsx:21 | Tooltip of the fifth star promises Alltime Favs on export, wrong for tracks already in rekordbox | fixed (9c81eac) |
| F6 | Standards | P2 | src/library/libraryActions.ts:304 | A rating undo step whose file is gone is kept, as specified, and blocks older steps | deferred (matters when a rated file is removed outside the app) |
| F7 | Standards | P2 | src/library/libraryActions.ts:129 | A Library rating can change which track Unrated shows | deferred (matters when switching between Library and Unrated midway) |
| F8 | Standards, Spec | P3 | src/library/libraryActions.ts:173, 181 | A list reload during a move can make Unrated jump or the moved row reappear briefly | cosmetic |
| F9 | Standards | P3 | src/screens/LibraryPage.tsx:139 | The ref and callback pattern is repeated three times | cosmetic |

Security: no findings.

User decision: Fix blocking + P1 (F1–F5)

## Round 2 (2026-12-24)

- Implementer: 9c81eac, tasks 7/9 (open: manual checks), checks: `npm run check` passes (frontend 51, Rust 56)
- Reviewed: 05b7bb4..9c81eac

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| F10 | Standards, Spec | P1 | src/library/libraryActions.ts:326 | Undo of a move holds `ratingBusyRef` through `refresh()`, so stars, Delete and Back to sorting silently do nothing until the lists have reloaded | fixed (a51657e) |
| F11 | Standards, Spec | Blocking | src/library/libraryActions.ts:164, 304 | Rest of F2: a `library_mp3s` read already running can overwrite stars set or undone on Unrated with older ones | fixed (a51657e) |
| F12 | Standards, Spec | Blocking | src/library/libraryActions.test.ts:632 | Test name ends "and undo clears it", but the test never runs undo | fixed (a51657e) |
| F13 | Standards | P3 | src/library/libraryActions.ts:36, 288 | An action refused by `ratingBusyRef` gives no message | cosmetic |

F1–F5 confirmed fixed (F2 except F11). Security: no findings.

User decision: Fix blocking + P1 (F10–F12)

## Round 3 (2026-12-24)

- Implementer: a51657e, tasks 7/9 (open: manual checks), checks: `npm run check` passes (frontend 55, Rust 56)
- Reviewed: 8388a87..a51657e

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| F14 | Standards, Spec | P3 | src/library/libraryActions.ts:289 | `⌘Z` pressed while the lists reload after an undo is ignored; the step is kept | cosmetic |
| F15 | Standards | P3 | src/library/useLibraryData.ts:24 | `recheckLibrary` and the pending state have no test; the repo has no setup for hook tests | cosmetic |
| F16 | Standards | P3 | src/library/useLibraryData.ts:36 | A superseded library read that fails still reports an error (older than this change) | cosmetic |

F10–F12 confirmed fixed. Security: no findings. Nothing blocking or P1, so no user decision was needed.

Final `npm run check`: passes (frontend 55, Rust 56).
