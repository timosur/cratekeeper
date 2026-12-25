## Why

The Library screen can preview a track, but it can't play music the way you listen to it: one track after another, shuffled, from a list you made. The user also wants the library on an offline MP3 player that takes an SD card, and on the phone in the car through the home VPN (UniFi). Today both mean copying files by hand and losing the genre and year selection.

## What Changes

- **Queue player on Library**: a row's play button plays that track, and then the rest of the list it was started from: a genre card with its filter, Recently added, or a playlist. A now-playing bar shows cover, title, artist, the waveform with click-seek, previous / play-pause / next and a shuffle toggle, and keeps playing when the user switches screens. On Library, rows no longer get their own preview player. Duplicates and Unrated keep theirs.
- **Lock screen and media keys**: title, artist and cover go to the phone's lock screen and the Mac's Now Playing, with play/pause, next and previous (Media Session API).
- **Playlists**: create, rename and delete playlists, add a track from its row, remove a track, and change the order. They are stored per library in `<library root>/playlists.json` (the NAS backup includes them). A track that has left the library is shown as missing, not removed.
- **Recently added**: a view of the 100 newest sorted tracks, sorted by when the file was created.
- **Cover art**: the cover embedded in an MP3 shows in its row, in the now-playing bar and on the lock screen.
- **Sync to SD card** (Mac only): pick a folder on the card, choose genres (and years in Electronic) and playlists, and look at a summary of what gets added and removed. Then the app copies only what is new and deletes only what it put there before, inside `<card>/Cratekeeper/<Library>/`. Playlists go onto the card as `.m3u` files.
- **Phone**: everything above except the SD card works on the phone as well. Away from home it runs over the VPN, as long as the Mac can be reached.

Out of scope:
- Downloading tracks to the phone for offline play. It needs HTTPS for phone access and gets its own change.
- Exporting the app's playlists to rekordbox.
- Moving a playlist entry along when its track is sorted again, moved to the other library or trashed. The entry shows as missing, and Undo makes it whole again.
- Changes to phone access for VPN addresses. UniFi VPN clients get private addresses, which phone access already lets in.
- Editing tags, or sorting the list by column.

Electronic and Commercial: both get the player, playlists (one file per library root), Recently added and cover art. SD card sync writes each library into its own folder on the card (`Cratekeeper/Electronic/Genre/Year/…`, `Cratekeeper/Commercial/Genre/…`) and only offers a year selection in Electronic. Syncing one library never touches the other library's folder on the card.

## Capabilities

### New Capabilities
- `library-player`: the queue player on Library: continuous play, shuffle, now-playing bar, lock screen and media keys, cover art, Recently added.
- `library-playlists`: playlists per library: storing, editing, missing tracks, two devices editing at once.
- `sd-card-sync`: copying a chosen part of a library and its playlists to a folder on a removable card and keeping it in sync.

### Modified Capabilities
- `phone-app`: Library on the phone also plays one track after another, shows covers, Recently added and playlists, and lets the user edit playlists.

## Impact

- Frontend: `src/screens/LibraryPage.tsx` (views, play buttons), a new `src/library/player.ts` hook/state with a now-playing bar in `src/shell/`, `src/shared/TrackRow.tsx` (an optional play handler instead of its own player), new playlist and SD card parts under `src/screens/library/`, `src/App.tsx`.
- Backend: new `src-tauri/src/playlists.rs` (load and save with revision), `src-tauri/src/card.rs` (plan and sync, progress event), `track_cover` in `src-tauri/src/tags.rs` (lofty, already a dependency), registration in `lib.rs`, and the phone calls `track_cover`, `playlists_load`, `playlists_save` in `src-tauri/src/phone/calls.rs`.
- No new dependency. Base64 for covers is a small function with a test.
- `README.md`: the Library section, Sync to SD card, and phone use over VPN.
