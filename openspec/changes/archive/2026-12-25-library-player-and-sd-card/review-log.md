# Review log: library-player-and-sd-card

- BASE: a4c05efa97055dfdcef2da132b97f8cb7312a2d3
- Branch: feat/library-player-and-sd-card
- Status: done

## Plan decisions

- D1: Task 1.1 (iPhone background playback, Media Session over HTTP, WKWebView media keys) needs a real iPhone, which no agent has. Moved to Manual checks as 10.5; the player is built with the fallbacks design.md names. design.md references updated.
- D2: Task 1.2 (df output on FAT32/exFAT) may use disk images made with `hdiutil` in a temp folder instead of a real card.
- D3: BASE includes the unpushed commit a4c05ef (plan for show-vinyl-offers-and-prices), which sat on local main; the pull request will show it too.

## Round 1 (2026-12-25)

- Implementer sections 2+4: 422efbd, 1578836, tasks 5/24, `npm run check` pass (Rust 255 tests)
- D4: `playlists_load`/`playlists_save` take `root` only, not `library` (root selects the library; design.md said both). Accepted: smaller, same behavior.
- Implementer sections 1+3: 97f0430, tasks 8/24, `npm run check` pass (Rust 273). FAT32/exFAT df fixtures recorded from hdiutil images. Known limits noted by implementer: a genre named `Playlists` shares the card's playlist folder; Unicode-normalisation-different names get recopied.
- Implementer section 5: be83694, 94756ed, tasks 11/24, `npm run check` pass (244 frontend, 273 Rust).
- D5: The repo's frontend tests run in node without a DOM, and `.tsx` with CSS modules can't load there. Bar tests cover the pure `showsBar`/`barButtons` functions in `src/shell/nowPlayingButtons.ts` instead of rendering; the look of the bar is manual check 10.4. No test infrastructure added.
- D6: `phoneElement` moved to `src/screens/sort/phoneElement.ts` so node tests can import it without React.
- Implementer section 6: d3a425c, tasks 15/24, `npm run check` pass (270 frontend, 273 Rust). Per D5, there is no render test for TrackRow with `onPlay`, nor for "Unrated unchanged"; Unrated/Duplicates rows are untouched in code. To review.
- Implementer sections 7–9: 3449b3d, tasks 19/24 (the 5 open are manual checks 10.1–10.5), `npm run check` pass (282 frontend, 273 Rust).
- Reviewed: a4c05ef...HEAD

Security (find): 0 findings at confidence >= 8; nothing to verify.

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| F1 | spec | Blocking | src/library/queue.ts:33-37,54-58 | Shuffle reorders the whole list: turning it on mid-queue replays tracks already played, and a shuffled start from row i also queues the rows before i. Spec: "remaining tracks … each once"; queue = "that track, then the tracks after it" | fixed (755d74e) |
| F2 | spec | Blocking | src/library/player.ts:33-47 | `showTrack` returns before loading the cover when there is no Media Session, so the bar never shows a cover there | fixed (755d74e) |
| F3 | spec | Blocking | src/library/player.ts:85-93 + audioRecovery.ts | On the phone, a track trashed on the Mac 404s, and since the root is reachable it is reported "can't be played." instead of "not in the library any more." | fixed (755d74e) |
| F4 | spec | P1 | src/library/player.ts:151-156 | `shuffleAll` saves shuffle=on for good, so every later row play starts shuffled | fixed (755d74e) |
| F5 | spec | P1 | src/screens/library/PlaylistsView.tsx:59 | Leaving missing entries out of the queue is inline in .tsx and untested | fixed (755d74e) |
| F6 | spec | P1 | src/library/player.ts:52 | Media Session `play` is bound to togglePlay, so a system "play" while playing pauses | fixed (755d74e) |
| F7 | standards | P1 | AGENTS.md "Where things are" | New modules are not in the map | fixed (755d74e) |
| F8 | standards+spec | P1 | src/App.tsx (backingUp, blank lines) | Unrelated churn | fixed (755d74e) |
| F9 | standards | P1 | src/shared/TrackRow.tsx:30-43 | One component with two modes; the queue row should be its own component, leaving TrackRow as before | fixed (755d74e) |
| F10 | standards | Rejected | usePlaylists/useStable | Reviewer only asked to check; the suppression is unchanged and has a reason | rejected (no defect found) |

Fix round: F1–F9

## Round 2 (2026-12-25)

- Implementer fix round 1: 755d74e, `npm run check` pass (289 frontend, 273 Rust)
- Reviewed: 755d74e~1..755d74e
- D7: F3 checks whether a track is gone by fetching its own audio URL with `Range: bytes=0-0` (404 = gone), on the phone only; no new backend call.

Security (find): 0 findings. Spec: 0 new findings, F1–F6 confirmed fixed with failing-before tests.

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| F11 | standards | P1 | AGENTS.md map | `src/shell/nowPlayingButtons.ts`, `src/screens/sort/phoneElement.ts`, `src/shared/CoverCell.tsx` not mapped | fixed (b7e3ae2) |
| F12 | standards | P1 | src/library/player.ts:~240 | Comment about `reachable` now sits above `gone` | fixed (c857073) |
| F13 | standards | P3 | library.module.css `.queuePlay` | Copies TrackRow's `.play`; AGENTS.md advises against relying on order between modules, so a copy is acceptable | cosmetic |
| F14 | standards | P3 | src/App.tsx:~296 | LibraryPage line reflowed to one line, done to stay under the 150-line lint limit | cosmetic |
| F15 | standards | Rejected | src/library/player.ts:~239 | Range fetch "bypasses backend.ts" | rejected (uses `fileUrl` from backend.ts; same-origin fetch of the URL the audio element already loads, cookie sent by default; D7) |

Fix round: F11, F12 (docs/comment only)

## Round 3 (2026-12-25)

- Fix round 2: b7e3ae2 (F11, F12 partial), c857073 (F12). Docs and a comment only, 5 lines: no reviewer; the orchestrator checked the diff.
- Final check: `npm run check` exit 0 (289 frontend tests, 273 Rust tests).
- Nothing blocking or P1 open. Status: done.
