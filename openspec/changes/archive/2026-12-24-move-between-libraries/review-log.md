# Review log: move-between-libraries

- BASE: 3e87c02dbf6150d516a1d8a6b8604113109bc829
- Branch: feat/move-between-libraries
- Status: done

## Round 1 (2026-12-24)

- Implementer: df76ed8, 335bcfc, tasks 8/12 (4 open are manual checks), `npm run check` passes (23 frontend, 48 Rust tests)
- Reviewed: 3e87c02...335bcfc

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| F1 | Spec | Blocking | `src/screens/sort/SortPage.tsx:22` | With "To Commercial" focused, Enter sorts into the first genre and Space toggles the player; the button can't be used from the keyboard | fixed (45f20a6) |
| F2 | Orchestrator | Blocking | `src/screens/sort/SortPage.tsx:78` | A refused or failed move leaves the selected track unloaded, so it can't be played until another one is selected | fixed (45f20a6) |
| F3 | Standards | Blocking | `src/library/libraryActions.ts:181` | While a copy between disks runs, the track can be sorted, deleted or rated: the move fails or the track ends up in both places; nothing shows that a move is running | fixed (45f20a6) |
| F4 | Spec | P1 | `src/library/libraryActions.ts:195` | A move that fails after a library switch is reported nowhere | fixed (45f20a6) |
| F5 | Spec, Standards | P1 | `src-tauri/src/moves.rs:170` | Refusal for a missing default folder is untested and repeats the library mapping of `other_library` | fixed (45f20a6) |
| F6 | Spec | P1 | `src-tauri/src/moves.rs` undo test | Asserts neither the messages, nor both contents, nor undo after the folder is back | fixed (45f20a6) |
| F7 | Standards | P2 | `src-tauri/src/moves.rs:110` | `execute_move` is synchronous and removes an overwritten target before a copy between disks is complete | deferred (matters when a genre or trash folder is on another disk than the incoming folder) |
| F8 | Standards | P2 | `src-tauri/src/moves.rs:203` | Undo says "Connect its disk" and keeps the step when the target folder was renamed or removed | deferred (matters when folders are renamed in Finder between move and undo) |
| F9 | Standards | P3 | `src-tauri/src/moves.rs:1,3` | Module comment outdated; `copy_to_partial` lives in `backup.rs` | cosmetic |

Security review: no findings.

User decision: Fix blocking + P1 (F1 to F6)

## Round 2 (2026-12-24)

- Implementer: 45f20a6, tasks 8/12 (4 open are manual checks), `npm run check` passes (27 frontend, 49 Rust tests)
- Reviewed: da44478..45f20a6

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| F10 | Spec | Blocking | `src/library/libraryActions.ts:205` | The selection is an index: when a long copy ends while another track is selected, the next track gets selected and a keypress acts on the wrong one | fixed (6431073) |
| F11 | Spec | P1 | `src/screens/sort/SortPage.tsx:81` | `pause()` before the audio is loaded doesn't stop the autoplay; a refused click pauses the track being worked on | fixed (6431073) |
| F12 | Spec | P1 | `design.md`, `spec.md` | Player handling and further clicks described wrongly, lock on the moving track missing | fixed (plan updated by the orchestrator, this commit) |
| F13 | Standards, Spec | P1 | `tasks.md` 3.2, 3.3 | F1 and F2 have neither a test nor a manual check | fixed (manual checks extended, this commit) |
| F14 | Spec | P2 | `src/screens/vinyl/VinylCollection.tsx:57` | Delete record can trash a track that is being copied: it ends up in the trash and in the other library | deferred (matters during a copy between disks) |
| F15 | Standards | P2 | `src/library/libraryActions.ts:205` | After switching libraries and back during a copy, the moved track stays listed until a rescan | deferred (matters during a copy between disks) |

F1 to F6 confirmed fixed. Security review: no findings.

User decision: Fix blocking + P1 (F10 to F13)

## Round 3 (2026-12-24)

- Implementer: 6431073, tasks 8/13 (5 open are manual checks; 3.5 added for F11), `npm run check` passes (28 frontend, 49 Rust tests)
- Reviewed: 08e4b3b..6431073

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| F16 | Spec | P3 | `src/screens/sort/usePlayer.ts:57` | Clicking before the audio has loaded: "Loaded: x.mp3" replaces "Moving to Commercial: x.mp3" in the status bar | cosmetic |
| F17 | Standards, Spec | P3 | `src/library/libraryActions.test.ts:236` | Test name mentions the search, but only the order changes in it | cosmetic |

F10 and F11 confirmed fixed. Security review: no findings.

User decision: none needed, nothing blocking or P1 open. Final `npm run check` by the orchestrator passes (28 frontend, 49 Rust tests, ffmpeg present).
