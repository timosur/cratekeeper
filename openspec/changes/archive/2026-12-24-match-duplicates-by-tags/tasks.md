# Tasks

## 1. Resolve safely

- [x] 1.1 In `useLibraryData.ts`, let the latest duplicate check win, and expose whether the first check is running, done or failed; verify with a frontend test of the extracted rule, or of `keepDuplicate` with mocked `invoke`, that an older answer doesn't replace a newer list
- [x] 1.2 In `keepDuplicate`, check again before trashing and allow one resolve at a time; verify with frontend tests (mocked `invoke`) that a second click on the other copy trashes nothing, a changed group trashes nothing and shows "Duplicates have changed. Check the list and try again.", a failed check trashes nothing, and an unchanged group trashes only the other copies with one undo step each

## 2. Match by tags

- [x] 2.1 Add a test helper that writes an MP3 with artist, title and a chosen length to `test_support.rs`; verify that `track_info_from_path` reads the three values back
- [x] 2.2 Extend `find_duplicates` with the match by artist, title and length and make it async; verify with Rust tests, the first of which fails before the change: different names in two folders (Electronic), same folder (Commercial), case and spaces ignored, an M4A or WAV with an MP3, another title, 3 s difference, 0/2/4 s not chained, and missing artist, title or length
- [x] 2.3 Keep groups free of files that don't match each other; verify with Rust tests that a match by name and tags is listed once, that A–B by name and B–C by tags give two groups, and that the existing file name tests of both libraries still pass

## 3. Duplicates screen

- [x] 3.1 Show the file name per copy, the cue sentence, the new count text, and the file name in the Keep button's hint and accessible name; verify the texts against the spec and with `npm run check`
- [x] 3.2 Show "Checking for duplicates…", the failed state and "No duplicates in <library>."; put the choice of text into `src/shared/tracks.ts` and verify it and the status summary with frontend tests
- [x] 3.3 Update `README.md`: what Duplicates finds, the 2 seconds, and the cues of a copy that isn't kept; verify the wording matches the app

## 4. Manual checks

On a copy of some tracks, not the real library:

- [ ] 4.1 Manual: the three reported pairs are listed; keep one copy of each, undo it, and use "Move to…"
- [x] 4.2 Manual: long file names fit in light and dark mode at the smallest window width, Keep works with Tab and Enter, and with two copies in one folder each row shows its file name and the accessible names of Play and Keep and the hint of Keep contain it
- [x] 4.3 Manual: on a copy of the whole Electronic library, the window stays usable during the first check and sorting a track feels as fast as before
- [x] 4.4 Manual: remove the read permission of a genre folder, open the app, go to Duplicates and rescan; the screen and the status bar say that the check failed, with the reason in the status bar, also after leaving the screen and coming back. Restore the permission: a rescan lists the duplicates. Then remove it again, rescan on Library, restore it, rescan on Library and open Duplicates: the failure message is gone
- [x] 4.5 Manual: with duplicates listed, pick the copy of the whole library (4.3) as another folder and press `⌘3` at once; the old ones are gone and "Checking for duplicates…" shows until the new folder is checked. Then pick a folder in which a genre folder can't be read: the list is gone and the screen says that the check failed
- [x] 4.6 Manual: rename the library folder in Finder while the app is open and rescan on Duplicates; the status bar says "Duplicate check failed" with the reason. Name it back and rescan: the list and the normal status are back
