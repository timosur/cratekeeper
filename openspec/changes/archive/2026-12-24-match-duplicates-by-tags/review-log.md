# Review log: match-duplicates-by-tags

- BASE: b1d734add151d09a810bf0997042d4c8a86525eb
- Branch: feat/match-duplicates-by-tags
- Status: done

## Round 1 (2026-12-24)

- Implementer: cd264a7, 9e38fe4, 5c21c29; tasks 8/11 (the 3 open ones are manual checks); `npm run check` passes (42 frontend, 65 Rust tests)
- Reviewed: BASE...5c21c29
- Deviation from design.md: the lock in `keepDuplicate` is a module variable instead of a ref, because a ref would reset on a library switch while a resolve still runs
- Reported by the implementer: play buttons of copies in one folder share the accessible name "Play <folder>"; after a failed first check the status summary says "checking for duplicates…"
- Security: no findings

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| R1 | Spec, Standards | Blocking | useLibraryRoot.ts:104, App.tsx:211, tracks.ts:165 | After a second failed check on rescan, or after leaving the screen, the reason is gone and the status bar says "checking for duplicates…" | fixed (7f29c33) |
| R2 | Standards | Blocking | libraryActions.ts:193 | During a resolve, delete or undo can still act on the kept copy, so every copy can end up in the trash | fixed (7f29c33) |
| R3 | Standards | Blocking | useLibraryData.ts:18 | After picking another folder, the old folder's duplicates stay until its check is done, or for good if it fails | fixed (7f29c33) |
| R4 | Spec | Blocking | specs, README | 0/2/4 s lists only the first two; spec and README don't say that the 2 seconds count from the shortest copy | fixed (7f29c33) |
| R5 | Spec | Blocking | tasks.md section 4, DuplicatesPage.tsx | No test or manual check for "First check fails" in the app and for the Keep button's hint and accessible name | fixed (838dba0) |
| R6 | Standards | P1 | libraryActions.ts:335 | An export during or after a failed first check gives no hint that duplicates weren't checked | fixed (7f29c33) |
| R7 | Spec | P1 | DuplicatesPage.tsx:53 | Play buttons and "Playing: …" don't tell copies in one folder apart | fixed (7f29c33) |
| R8 | Standards | P1 | DuplicatesPage.tsx:46, two test imports | Indentation and missing spaces | fixed (7f29c33) |
| R9 | Standards | P2 | useLibraryData.ts:63 | An outdated check that fails reports its error over a newer good list | deferred (matters when a check fails while another one runs) |
| R10 | Spec | P2 | tracks.ts:65, moves.rs:142 | Existing: two same-named copies trashed within one millisecond would overwrite each other in the trash | deferred (matters when three or more same-named copies are resolved at once) |

User decision: fix blocking + P1 (R1–R8). R9 and R10 are deferred. For R2, R3 and R4 the spec was made more precise; for R5 the manual checks were extended.

## Round 2 (2026-12-24)

- Implementer: 7f29c33 (R1–R4, R6–R8; R5 by the orchestrator in 838dba0); `npm run check` passes (47 frontend, 65 Rust tests)
- Reviewed: 838dba0..7f29c33
- Reported by the implementer: during a resolve, a Sort move with "overwrite", deleting a vinyl record, "Back to sorting" and rating on Unrated can still act on a sorted copy
- R1–R8 confirmed as fixed. Security: no findings
- The actions reported by the implementer can't lose a file for good, except a Sort move with "overwrite", which the user chooses

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| R11 | Spec, Standards | Blocking | useLibraryRoot.ts:95 | After a failed rescan, the status bar can still lose "Duplicate check failed: <reason>": when the scan fails too (disk disconnected), only the raw error shows; when a list is already there, the message is cleared | fixed (511d752) |
| R12 | Spec, Standards | Blocking | tasks.md section 4 | "Another folder picked": no test or manual check that the old list is gone | fixed (ff91bf4) |
| R13 | Spec | P1 | tasks.md 4.2, design.md, proposal.md | 4.2 asks for a hint on Play that doesn't exist; design still says "a ref"; proposal has the old 2-second wording | fixed (ff91bf4) |
| R14 | Spec | P2 | VinylCollection.tsx:57 | Deleting a vinyl record while a Keep on one of its tracks runs can put every copy in the trash | deferred (matters when a record is deleted within the moment a Keep takes) |
| R15 | Standards | P3 | DuplicatesPage.tsx:55, libraryActions.ts:343 | Indentation of the `info` block; existing toast says "1 duplicate track were exported" | cosmetic |

User decision: fix blocking + P1 (R11–R13). R14 is deferred, R15 is cosmetic.

## Round 3 (2026-12-24)

- Implementer: 511d752 (R11); checks: 49 frontend, 65 Rust tests
- Reviewed: 17f3311..511d752
- `npm run check` run by the orchestrator on 511d752: passes
- R11–R13 confirmed as fixed. Security: no findings. Nothing blocking

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| R16 | Spec, Standards | P1 | useLibraryData.ts:61 | After a failed check, a good check run from another screen doesn't clear "Duplicate check failed: …" on Duplicates; the outdated message stands over a good list until the next rescan or visit | fixed (e84f080) |
| R17 | Spec | P1 | tasks.md 4.5, proposal.md Impact | 4.5 may miss "Checking for duplicates…" with a small folder; Impact lacks two files | fixed (with this log entry) |
| R18 | Standards | P2 | libraryActions.ts:170, 304 | After an undo or "Back to sorting", the scan error or success message can replace the reason of a failed duplicate check | deferred (matters when the check fails right after an undo) |

User decision: fix P1 (R16, R17), then finish. R18 is deferred.

## Round 4 (2026-12-24)

- Implementer: e84f080 (R16); checks: 50 frontend, 65 Rust tests
- Reviewed: dfa67fa..e84f080
- `npm run check` run by the orchestrator on e84f080: passes (50 frontend, 65 Rust tests)
- R16 and R17 confirmed as fixed. Standards and Security: no findings

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| R19 | Spec | P1 | tasks.md 4.4 | No test or manual check that the outdated failure message is cleared from another screen (R16) | fixed (with this log entry, 4.4 extended) |

Finished as the user decided in round 3. Manual checks 4.2–4.6 done by the user; 4.1 is open
