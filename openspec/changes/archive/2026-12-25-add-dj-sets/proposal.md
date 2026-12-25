# Proposal

## Why

The user has recorded sets for years: MP3s of an hour or more, without tags, whose only information is a file name like `einstein - boulderroom after hours 22-11-24.MP3`. They should be sorted, easy to find and listen to again, and safe in the library, without being mistaken for tracks. Today the app takes their folder `01 Sets` for a genre.

## What Changes

- **A place for sets**: `01 Sets` in Electronic is no longer a genre. Sets stay out of the genre pads, the Library lists, Unrated, Duplicates, "In library" on Get music and the rekordbox exports. The NAS backup includes them, as it does every file of the library.
- **Sets screen** (`⌘8`): all sets by year, newest first, with a text filter. New files are listed on top under "To file".
- **Filing**: the app suggests date and name from the file name; the user confirms them and can add event, style and who played. The set becomes `01 Sets/2024/2024-11-22 einstein - boulderroom after hours.mp3`. The details are saved as tags in the MP3.
- **Track list**: pasted or typed text such as `12:30 Artist - Title`, saved in the MP3. Each line shows whether the library has the track, a click plays the set from that time, and the matched tracks can be saved as a playlist.
- **Listening**: sets play in the now-playing bar and continue where the user stopped, remembered per device.
- **Star rating** and **Delete** (to the trash), both undone with `⌘Z`.
- **"Add sets…"** copies recordings from anywhere, such as a recorder's card, into `01 Sets`. The originals stay.
- **SD card**: "01 Sets" can be picked in "Sync to SD card…" as a whole or by year.
- **Phone**: list, play, jump by track list and rate. Filing, editing, adding and deleting stay on the Mac.

**Electronic and Commercial**: only Electronic has sets. In Commercial the Sets screen says so and offers to switch. The name `01 Sets` is reserved in both, so a genre can't be called that in either.

**Out of scope**: sets in Commercial, sets by other DJs as a category of their own, recognising tracks from the audio, track lists from rekordbox histories, marking tracks while listening, converting WAV and other formats, cutting or normalising recordings, exporting sets to rekordbox, uploading them, and sending sets from the phone.

## Capabilities

### New Capabilities

- `dj-sets`: keeping recorded DJ sets in the Electronic library: where they are, adding and filing them, details and track lists, listening, rating and deleting.

### Modified Capabilities

- `sd-card-sync`: sets can be picked for the card next to the genres.
- `phone-app`: "More" offers Sets.
- `phone-access`: a phone may also reach the audio files in `01 Sets`, to play and rate them.

## Impact

- **Backend**: new `src-tauri/src/sets.rs` (list, add, save); `library.rs` (reserved name), `scan.rs` (Library list without sets), `tags.rs` (the safe tag writer used for ratings also writes a set's details); `phone/paths.rs`, `calls.rs`, `api.rs`, `undo.rs`.
- **Frontend**: new folder `src/screens/sets/`; `App.tsx`, `SideNav.tsx`, `tracks.ts`, `useLibraryData.ts`, `libraryActions.ts`, `LibraryPage.tsx` (SD card choices), `NowPlaying.tsx`, `player.ts` (start at a position), `match.ts`, `playlists.ts`.
- **Other changes**: `add-auto-mix` is being built and changes `player.ts` and `NowPlaying.tsx` too. This change is built on `main` without it; whichever is merged second resolves the overlap.
- **Dependencies**: none new. `master.db` is not touched.
- **Docs**: `README.md`, `AGENTS.md`.
