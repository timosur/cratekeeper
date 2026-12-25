# Tasks

Use a temporary library and `RBXPORT_TEST=1` for every test, never `~/Music`. "Both libraries" means a test for Electronic and one for Commercial.

## 1. Check the assumptions

- [x] 1.1 Find out what design.md marks as "(unverified)": wavesurfer with `peaks` and a kept `media` element (read its source, then try in a browser that no whole file is loaded), the host of Discogs covers (from a real API answer), and note what only an iPhone can show for 8.0. Verify by replacing each "(unverified)" in design.md with the result; if wavesurfer can't do it, choose the fallback named there

## 2. Safer changes, on the Mac first

- [x] 2.1 Add `sort_track` and `trash_track` and let the window use them instead of `plan_move` and `execute_move`. Verify with Rust tests for both libraries: moved, conflict moves nothing, keep both, overwrite, file that appears after the check, MP3 without rating, missing year; and that the present frontend tests pass
- [x] 2.2 Add `resolve_duplicate`, with check and change under the lock, and use it in `keepDuplicate`. Verify with Rust tests for both libraries: keep one, move the kept one, group changed, check fails, a copy that can't be moved returns the moves done, and two threads keeping different copies leave one in its folder
- [x] 2.3 Replace the typed answer to a name conflict with a dialog. Verify with frontend tests that each button sends its choice and that "Cancel" moves nothing
- [x] 2.4 Make `create_genre` refuse names that leave the library or are reserved. Verify with a Rust test over `../x`, `a/b`, `.x`, `_TRASH`, the incoming folder and a normal name
- [x] 2.5 Give drafts a revision and a lock, and queue the editor's saves behind a cut. Verify with Rust tests: old revision refused and snippet kept, draft without the field, finished draft not created again, edit during a cut kept; and with a frontend test for the message
- [x] 2.6 Move deleted drafts to the trash. Verify with Rust tests: audio is in the trash, a second draft with the same ID keeps both, next ID as before
- [x] 2.7 Update `README.md` (name conflict, deleted drafts, draft changed elsewhere) and verify that the texts match the app

## 3. Calls from the phone

- [x] 3.1 Add the made-up roots and the function from path to file. Verify with a Rust test table for both libraries: incoming, genre, linked genre folder, draft; refused: `..`, absolute, link to a file, trash, `_VINYL` outside a draft, unknown library, unsupported format; and that no answer contains the real folder
- [x] 3.2 Add `/api/call` with IDs, waiting, results and limits. Verify with Rust tests: result at once, 202 and later result, same ID runs once also when sent twice at the same time, another phone's ID unknown, results dropped after 10 minutes, the 17th call refused, a call finishes after its connection is closed
- [x] 3.3 Move list, rate, sort, trash and undo to calls, add all other library calls from design.md, and remove the old routes. Verify with Rust tests for both libraries per call, including overwrite refused, unknown genre and source file gone
- [x] 3.4 Extend undo to all changes. Verify with Rust tests: back to sorting, rating on Library, both copies of a duplicate, move to the other library, original place taken, file moved on, steps of a former folder dropped
- [x] 3.5 Verify with one Rust test over the whole list of window commands that each is either allowed on purpose or refused, that exports, backup, folders, token and pairing are refused, and that without a cookie every route except page and pairing is refused and writes nothing
- [x] 3.6 Extend `phone-change` and let the window read its lists again. Verify with Rust tests for the content per call and with frontend tests: selection and playback stay, lists are read, other library ignored

## 4. The app's screens in the phone's browser

- [x] 4.1 Add `src/shared/backend.ts` with the window's version, move all Tauri calls to it and add the lint rule. Verify that `npm run lint` fails on a direct import, and that all frontend tests pass
- [x] 4.2 Add the phone's version: calls with IDs, asking for results, lost connection, not paired. Verify with frontend tests with a mocked `fetch`: slow call, connection lost before and after arrival, result after waking up, result not known with its message and a new read, nothing sent twice
- [x] 4.3 Render the app on the phone after pairing, start with Sort, and hide what only the Mac has. Remove the old phone page once its tests are carried over. Verify with frontend tests for the offered screens, the library switch that leaves the Mac alone, and undo; and with a check in `npm run build` that the phone's files contain no Tauri code
- [x] 4.4 Adapt the shell: bottom bar with counts, "More", status line, toasts, theme of the phone, page policy. Verify with a Rust test for the policy, and in a browser at 375 px that nothing scrolls sideways

## 5. Sort, Library, Unrated and Duplicates on the phone

- [x] 5.1 Adapt Sort with one audio element, list with search, year lookup, create genre and move to the other library. Verify with frontend tests: next track after each action, pick from the list, buttons disabled while an action runs, texts for missing year and rating; and in a browser at 375 px
- [x] 5.2 Adapt Library, Unrated and Duplicates. Verify with frontend tests for a track that is gone and a duplicate resolved elsewhere, and in a browser at 375 px with a generated list of 10,000 tracks
- [x] 5.3 Rewrite the phone part of `README.md` for these screens: what works, what stays on the Mac, undo, who gets in and what a paired phone can do. Update map and threat model in `AGENTS.md`. Verify that labels match the app and every named path exists

## 6. Get music on the phone

- [x] 6.2 Add the upload. Verify with Rust tests for both libraries: complete file, name taken, connection cut, shorter than announced, over 1 GB (limit passed in), names with `/`, `..` or a leading `.`, unsupported format, leftovers removed at start, no cookie writes nothing
- [x] 6.3 Let "Add files…" send files one after the other with progress, and adapt the screen. Verify with frontend tests: one of three fails and is named, the others are listed; and in a browser at 375 px
- [x] 6.4 Update `README.md` (Get music on the phone, 1 GB limit) and verify the labels

## 7. Add vinyl on the phone

- [x] 7.1 Allow the draft calls, taking only track list and text fields from the phone, and emit `phone-drafts`. Verify with Rust tests: foreign cover address, ID and snippet name ignored or refused, both libraries, and with a frontend test that the Mac's list is read and an open editor stays
- [x] 7.2 Add `vinyl_record_state`, recording that goes on without the phone, and the 60-minute limit. Verify with Rust tests with `ffmpeg`'s generated tone as input: state, second start refused, stop after the limit keeps the audio, app quit leaves the draft's snippets
- [x] 7.3 Return the duration with the waveform and cut on the phone without loading the whole file. Verify with a Rust test for the duration and with a frontend test that the player gets both
- [x] 7.4 Adapt Add vinyl and its panels, with the hint instead of the token field. Verify with frontend tests for the hint and a recording found running, and in a browser at 375 px
- [x] 7.5 Update `README.md` (vinyl on the phone, recording on the Mac's input, 60 minutes) and verify the labels
- [x] 7.6 Run `npm run check` with `ffmpeg` installed and confirm that it passes

## 8. Manual checks

On a copy of a library, with the built app and the iPhone:

- [ ] 8.0 Manual: before merging, check what 1.1 left for the iPhone: next track starts by itself, playback with the screen locked, file picker for MP3, WAV and FLAC, a large upload, links that open outside and return
- [ ] 8.1 Manual: go through all six screens in both libraries on a small iPhone, in light and dark, sideways and with VoiceOver: change the screen in the bar and through "More", look a track up by artist and title, see that nothing scrolls sideways, and that switching the library on the phone shows the same screen in the other library and leaves the Mac's as it is
- [ ] 8.2 Manual: over the UniFi VPN with Wi-Fi off, sort, rate on Library, resolve a duplicate, and undo each
- [ ] 8.4 Manual: record a vinyl track from the phone with the turntable on the Mac's input, lock the phone in between, cut it by touch and finish the record
- [ ] 8.5 Manual: use Mac and phone at the same time: sorting on both, one draft open on both, also finished and deleted on the phone while text is typed on the Mac; playback on the Mac goes on
- [ ] 8.6 Manual: on the Mac, check that all screens look as before, and sort with a name conflict in the new dialog, by keyboard too
- [ ] 8.7 Manual: scroll and search a library of the user's real size on the phone, and one of 10,000 tracks if that is smaller
