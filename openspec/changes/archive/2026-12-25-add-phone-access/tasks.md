# Tasks

Use a temporary library and `RBXPORT_TEST=1` for every test, never `~/Music`.

## 2. File changes don't overlap

- [x] 2.1 Make `execute_move` refuse a target that appeared after the check. Verify with Rust tests that fail without the fix: free target taken, numbered name taken, both files unchanged; and that overwrite, rename and same-file moves still work
- [x] 2.2 Add the lock and use it in the commands listed in design.md, with inner functions that don't lock; make the commands that were not async async. Verify with a Rust test per command that it waits while the lock is held, one that rates and moves the same file from two threads and finds it once, and that all existing tests pass
- [x] 2.3 Disable both export buttons while an export runs. Verify with a frontend test that a second export is not started
- [x] 2.4 Update `README.md` (conflict handling); verify that the message matches the app

## 3. Server and pairing

- [x] 3.1 Add the dependencies and `phone/mod.rs`: `phone_configure`, start, stop, state, port in use, refused public addresses. Verify with Rust tests on a free port: off means connection refused, on, off again, repeated call with new roots, port taken with its message, and a table of private and public addresses
- [x] 3.2 Add `phone/pairing.rs`: code, tokens, `phones.json`, unpair all. Verify with Rust tests: right code, used code, 5 wrong entries, older than 5 minutes (time passed in), restart keeps phones, unpair refuses the next request, unreadable file means none paired, the file holds no token, the cookie has its flags
- [x] 3.3 Add the Phone part to Settings and call `phone_configure` at start and when a folder changes. Verify with frontend tests: on by default, turned off stays off, both roots passed, new root passed after picking a folder, error shown

## 4. Sorting through the API

- [x] 4.1 Add the track path check and the list. Verify with Rust tests for both libraries: relative paths, empty folder, missing folder with its message while the other library works, and `..`, absolute path, link out of the folder, folder and unsupported format refused
- [x] 4.2 Add audio. Verify with Rust tests: whole file, a range from the middle answers 206 with the right bytes, path outside refused
- [x] 4.3 Add rate, move and trash. Verify with Rust tests: Electronic with year and without, Commercial, unknown genre and `../Other` create nothing, name taken moves nothing and "Keep both" adds a number, MP3 without rating refused, other tags unchanged after a rating, name taken in the trash keeps both, file gone
- [x] 4.4 Add undo. Verify with Rust tests: move, trash, rating back to 2 stars, file moved on drops the step, original place taken keeps it, nothing to undo, each library has its own steps
- [x] 4.5 Verify with one Rust test over all routes that without a cookie every one except the page and pairing is refused and no file changes

## 5. Phone page

- [x] 5.1 Add `phone.html`, the second Vite input and serving it from the app, with icon and home screen settings. Verify with `npm run build` that `dist/phone.html` exists and with a Rust test that only bundled files are served
- [x] 5.2 Add the page's state without React: list, shown track after sort, trash, undo and reload, one action at a time, connection lost, not paired. Verify with frontend tests with a mocked `fetch` for every scenario of "List incoming tracks" and "Failures on the phone lose nothing", including that nothing is sent twice
- [x] 5.3 Add `PhoneApp.tsx` with all states from design.md. Verify the texts for missing year, missing rating, name taken and unsupported format with frontend tests, and the rest with `npm run check`
- [x] 5.4 Document phone access in `README.md`: turning it on, address and fixed IP, VPN, home screen and pairing, what works, that the Mac must be awake, plain HTTP at home and "Unpair all". Verify that labels match the app

## 6. The Mac follows

- [x] 6.1 Emit `phone-change` after every change and handle it in the window. Verify with a Rust test for the content per action and with frontend tests: other track sorted keeps the selection, selected track sorted selects the next, undo brings it back, rating updated, other library ignored
- [x] 6.2 Update `AGENTS.md`: "Where things are", and requests from the network in the threat model. Verify that every path named exists
- [x] 6.3 Run `npm run check` and confirm that it passes with `ffmpeg` installed

## 7. Manual checks

On a copy of a library, not the real one:

- [ ] 7.0 Manual: before merging, check the points design.md marks as "(unverified)" on the iPhone with the built app: the home screen page opens without the browser bar and stays paired, audio plays and jumps, goes on with the screen locked and starts by itself for the second track, all of it also over the UniFi VPN with Wi-Fi off and with the Mac app's window hidden. Replace each "(unverified)" with the result; if one fails, the design has to be revised
- [ ] 7.1 Manual: turn phone access on in the built app, answer macOS's firewall question, add the page to the home screen and pair; restart the app and the phone: still paired; change the Mac's network: Settings shows the new address
- [ ] 7.2 Manual: away from Wi-Fi over the VPN, play and jump in an MP3, M4A, WAV, AIFF and FLAC file; note in `README.md` which formats don't play
- [ ] 7.3 Manual: sort ten tracks in Electronic and three in Commercial, with a rating during playback, a typed year, a name conflict, trash and undo; pick another folder on the Mac and see the phone list it; lock the phone, sort a track on the Mac and unlock it: the list is up to date
- [ ] 7.4 Manual: a track plays on the Mac's Sort screen while the phone sorts others: playback and selection stay; click Rescan on the Mac while sorting on the phone: no sorted track comes back
- [ ] 7.5 Manual: put the Mac to sleep, quit the app and turn off the VPN in turn: the phone says it can't reach Cratekeeper and recovers with "Try again"; during playback, a short drop goes on by itself at the same place, a longer one does so after "Try again" (iOS may want a tap on play), "Reload audio" works when it appears, and none of them says that the file can't be played
- [ ] 7.6 Manual: layout in light and dark mode, on a small iPhone, with VoiceOver and with many genres; the Phone part in Settings by keyboard
- [ ] 7.7 Manual: while a track is copied to another disk (To Commercial with that library on a USB stick), the Mac's window can still be used, and a rating given meanwhile is saved once the copy is done
