# Tasks

## 1. Load a playlist

- [x] 1.1 Verify the points design.md marks as unverified: load a private playlist's embed page (ask the user for a link) and open `https://www.beatport.com/search/tracks?q=…` in a browser; verify by correcting design.md and, if the behavior differs, the spec
- [x] 1.2 Add `src-tauri/src/intake/spotify.rs`: playlist ID from the pasted text, embed page to name and tracks, playlist length; share the HTTP client in `vinyl/discogs.rs`. Verify with Rust tests on trimmed samples: all link forms, album link and other hosts refused, episodes left out, not-found page, unreadable page, 100 of 200, length unknown
- [x] 1.3 Add `src/screens/music/match.ts`; verify with frontend tests for every scenario of "Mark tracks already in the library" except the arriving track, plus non-Latin titles, "Tyler, The Creator" and an empty title never matching
- [x] 1.4 Add the Get music screen with link field, list, marks, notes, empty and loading state, `⌘7`, side nav entry and status summary; keep it mounted, remember the last link, keep the list when loading fails. Verify the summary with a frontend test and the rest with `npm run check`
- [x] 1.5 Document the screen, its limits and `⌘7` in `README.md`, add the new files, Spotify and Bandcamp to `AGENTS.md`; verify that labels match the app

## 2. Shops

- [x] 2.1 Add `intake/bandcamp.rs` with retries and the host check; verify with Rust tests on a sample answer: results parsed, own domain, `http` and `https://evil.com/.bandcamp.com/` not linked, unreadable answer is an error
- [x] 2.2 Add the lookup sequence outside React, so it can be tested: only missing tracks, one at a time, progress, stop on error and continue, dropped for a new playlist, bootlegs not offered. Verify with frontend tests that use a mocked `invoke`
- [x] 2.3 Add the shop buttons and the opener patterns; verify the search URLs with a frontend test for Bandcamp, Beatport and Google that includes `&`, `#`, `?`, quotes, brackets and a word starting with `-`
- [x] 2.4 Add shops to `README.md`, including why Beatport is only a search link; verify that labels match the app

## 3. Files into the incoming folder

- [x] 3.1 Split the copy half out of `move_across_disks` and add the Add files command; verify that the existing move tests still pass and with Rust tests: identical copies with originals kept, name taken, file from the same library, one of three failing without a partial file, folder missing and not created
- [x] 3.2 Add new tracks to Sort without changing the selection; verify with frontend tests: selected track kept in every sort order and with a search, empty list, library switched meanwhile
- [x] 3.3 Add "Add files…" with its messages and update the marks afterwards; verify the messages, the canceled dialog and an arriving track being marked with frontend tests
- [x] 3.4 Document Add files in `README.md`, including unpacking ZIPs and that originals stay; verify that labels match the app

## 5. Manual checks

On a copy of a library, not the real one:

- [x] 5.1 Manual: load one of your own playlists: order, marks and the 100-track note are right; the list and its Bandcamp results are still there after a visit to Sort, without a new check; after a restart and after a switch to the other library the link is filled in
- [x] 5.2 Manual: Buy on Bandcamp, Search Bandcamp, Search Beatport, Search Google open the right page in the browser
- [x] 5.6 Manual: add bought files from Downloads; the originals are still there
- [x] 5.7 Manual: Add vinyl works as before; layout and keyboard use of the new screen in light and dark mode
- [x] 5.8 Manual: while "Checking Bandcamp… n of m" counts up, the other buttons work; go offline during the check: it stops with "Bandcamp check stopped: …", and "Continue" finishes it once online
