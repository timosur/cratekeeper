# Proposal

## Why

Duplicates compares only file names, so it misses the same track saved under two names, such as `15393810_All The Little Things_(Undercatt Remix).mp3` and `All The Little Things (Undercatt Remix).mp3`. In the user's Electronic library (measured 2026-12-24) it finds 2 tracks, while 71 more pairs have the same artist, title and length; 69 of those pairs contain identical audio.

## What Changes

- **Duplicates** also lists tracks whose artist and title tags match (case ignored) and that are each at most 2 seconds longer than the shortest of them. Matching by file name stays as it is.
- Copies found by their tags count even when they are in the same folder.
- Each copy shows its file name, because the folder alone no longer tells copies apart.
- The screen says that rekordbox cues of a copy that isn't kept are lost at the next export.
- The check no longer blocks the window, and the screen says "Checking for duplicates…" until the first check is done.
- Before anything is trashed, the app checks that the listed copies are still there, and it handles one "Keep" at a time.

It works in Electronic and Commercial. The only difference stays the file name rule: in Commercial, a file name counts only when it is in more than one genre.

Out of scope:

- Comparing the audio itself, or similar but unequal tags (`Dusky` and `Dusky feat. X`, typos).
- Comparing the two libraries with each other, or incoming tracks with sorted ones.
- Resolving several duplicates at once, or choosing the copy to keep automatically.
- Carrying cues in rekordbox over from a trashed copy to the kept one.
- Marking two tracks as "not duplicates".

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `music-libraries`: what counts as a duplicate, what the Duplicates screen shows, and how resolving one protects the kept copy.

## Impact

- `src-tauri/src/scan.rs`: `find_duplicates` and its tests.
- `src/library/useLibraryData.ts`, `src/library/useLibraryRoot.ts`, `src/library/libraryActions.ts`, `src/shared/tracks.ts`, `src/screens/DuplicatesPage.tsx`, and `src/App.tsx` with the status summary.
- The duplicate counter and the reminder after a rekordbox export will show higher numbers.
- `README.md`. No new dependency; no file, tag or `master.db` format changes.
