# Tasks

## 1. Backend foundation

- [ ] 1.1 Add the `keyring` crate and commands to save/read/clear the Discogs token in the Keychain; verify by saving a token, restarting the dev app and seeing it is still known
- [x] 1.2 Add a tool lookup for `ffmpeg` (PATH, `/opt/homebrew/bin`, `/usr/local/bin`) and a command reporting which are missing; verify with a unit test using a temp dir as fake bin dir
- [x] 1.3 Implement next record ID from `[VINYL dddddd-` file names in the library plus `_VINYL/drafts/*`; verify with a unit test covering empty library, gaps and drafts
- [x] 1.4 Implement draft read/write/delete under `_VINYL/drafts/<id>/draft.json`; verify with a round-trip unit test
- [x] 1.5 Add the `[VINYL …]` prefix helper and use it in the year Find; verify with a unit test and by clicking Find on a prefixed track in the dev app

## 2. Discogs

- [x] 2.1 Implement Discogs search and release fetch (tracklist, images) with the MusicBrainz-style retry on 429/5xx; verify with a unit test on a saved Discogs JSON response
- [x] 2.2 Map a Discogs release to a draft (per-track artist falling back to release artist, positions as on the record) and detect an existing release by label + catno in the library and drafts; verify with unit tests

## 3. Snippets

- [ ] 3.3 Implement recording via ffmpeg avfoundation with input list, level events and stop; add `NSMicrophoneUsageDescription` to `Info.plist`; verify by recording from an input in the built app
- [x] 3.4 Implement cutting start–end to a 320 kbps MP3 in the draft folder; verify with a unit test that the output length matches the selection (skipped when ffmpeg is missing)

## 4. Add vinyl screen

- [ ] 4.1 Add the Add vinyl view with token prompt, missing-tool notice with the `brew install` command, search, result list and duplicate warning; verify each state in the dev app
- [ ] 4.2 Add the draft view: editable tracklist, per-track Find / paste URL / Record, missing-snippet markers, draft list with remaining counts and delete; verify a draft survives an app restart
- [ ] 4.3 Add the cut view with wavesurfer Regions: play, select, preview, save, replace; verify a saved cut plays back with the chosen length

## 5. Finish

- [x] 5.1 Implement Finish: check all target names are free, write MP3s with the specified tags and cover into the incoming folder, delete the draft; verify with a unit test reading the tags back and a conflict test that writes nothing
- [ ] 5.2 Verify end to end in the built app: add a release, finish it, see `[VINYL …]` tracks in the queue with release year, rate and move one, and check the title in rekordbox after Write to Rekordbox DB

## 6. Vinyls collection

- [x] 6.1 Add `vinyl_records` (group library vinyl files by ID, skip the trash) and `vinyl_delete_record` (move a record's files to the trash), and make "already added" ignore the trash; verify with the finish unit test covering listing, deleting and ID reuse
- [ ] 6.2 Add the Vinyls screen (⌘5, Add vinyl moves to ⌘6): filter, play, Delete record with confirmation; verify in the built app

## 7. Docs

- [x] 7.1 Add an Add vinyl section to the README (Discogs token, `brew install ffmpeg`, microphone permission, file naming, `_VINYL/drafts` format for the migration script); verify the documented commands run

## Workflow follow-up

- Write and run the one-off vinyl-manager migration script against the `_VINYL/drafts` format, outside this repo's app code.
- Archive this change after release.
