# Review log: get-music-from-spotify-playlist

- BASE: b1d734add151d09a810bf0997042d4c8a86525eb
- Branch: feat/get-music-from-spotify-playlist
- Status: done

## Round 1 (2026-12-24)

- Implementer: section 1 5b9217e, checks pass. No test yet: list stays when loading fails (asked for in section 2); staying listed across screens and the remembered link are manual check 5.1.
- Section 2: 5ee9bfa, section 3: 0c075fd, section 4: 92e216b. Tasks 17/24 (7 manual checks open), `npm run check` passes: 73 frontend, 79 Rust tests.
- Reported without an automated test: labels and clicks of the shop buttons.
- Reviewed: b1d734a...92e216b
- Security review: 0 findings.

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| R1 | Spec | Blocking | match.ts:56, session.ts:41,52, MusicPage.tsx | MP3 directly in the library root (location '') is not marked and can hide a sorted copy | fixed (908529b) |
| R3, R4, R6 | Spec | Blocking | tasks.md | "No video found", missing tools, Bandcamp progress and Continue have no test or check | fixed (checks 5.8, 5.9) |
| R5, R7 | Spec | Blocking | tasks.md | Disabled buttons, row text and link after a library switch not in the checks | fixed (checks 5.1, 5.3) |
| O1 | Orchestrator | P1 | match.ts | "X Extended Remix" is not recognised as "X Remix"; spec and design extended | fixed (908529b) |
| S2 | Standards | P1 | libraryActions.ts:4 | Imports artistNames from a screen's folder | fixed (908529b) |
| S6 | Standards | P1 | tracks.ts:150 | Status asks to load a playlist when one is loaded | fixed (908529b) |
| R8 | Spec | P1 | spec.md | Quitting during a cross-disk copy can leave a hidden partial file | fixed (spec) |
| R9 | Docs | P1 | README.md | Sentence on the playlist sits under "Add files" | fixed (908529b) |
| R2 | Spec | P2 | session.ts:54 | Bandcamp is asked with the first artist only | deferred (matters when hits are often missed for tracks sold under another artist) |
| S4 | Standards | P3 | MusicPage.tsx:31 | Missing-tools list duplicated from VinylPage | cosmetic |
| S5 | Standards | P3 | MusicPage.tsx:130 | Needless copy of the tracks | cosmetic |

User decision: Fix blocking + P1

## Round 2 (2026-12-24)

- Implementer: 908529b, checks pass (78 frontend, 80 Rust tests)
- Reviewed: 7e3f984..908529b
- Standards and security: 0 findings. All round 1 fixes confirmed.

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| T2 | Docs | P1 | README.md:96 | "Nothing is added" too strong for a cross-disk copy | fixed |

User decision: Fix both. Docs only, under 20 lines: checked by the orchestrator, no further review round.

- Final `npm run check` by the orchestrator: passes (78 frontend, 80 Rust tests; ffmpeg installed). Open: manual checks 5.1-5.9.
