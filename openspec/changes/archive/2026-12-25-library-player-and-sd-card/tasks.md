# Tasks

## 1. Verify the card tools first

- [x] 1.2 Run `/bin/df -k` on a mounted exFAT and a FAT32 volume (a real card, or disk images made with `hdiutil create -fs "MS-DOS FAT32"` / `-fs ExFAT` in a temp folder) and save both outputs as test fixtures for 3.1. Confirm `File::set_modified` works on both. Done when the fixtures are committed; this group may be folded into section 3.

## 2. Playlists backend

- [x] 2.1 `src-tauri/src/playlists.rs`: `playlists_load` and `playlists_save` with revision, `lock_playlists`, validation (names, unique case-insensitive, relative paths without `..`, limits), and writing through a `.tmp` + rename. Register them in `lib.rs`. Tests: missing file loads empty and writes nothing; a stale revision is refused with "Playlists were changed on another device. They have been read again; try once more."; an invalid file is refused and not overwritten ("playlists.json can't be read: …"); `../../etc/passwd` and absolute paths are refused with "A playlist names a file outside the library."; a taken name is refused with "A playlist named Car already exists."; a leftover `.tmp` doesn't break a save; the two libraries keep separate files.
- [x] 2.2 A test that `playlists.json` in a root is not listed as a genre, track, duplicate or export entry, in Electronic and in Commercial.
- [x] 2.3 Phone: add `playlists_load` (read) and `playlists_save` (change) to `phone/calls.rs`, with the root from `open_library`. Tests: a paired phone loads and saves; a save with `..` is refused; an unpaired request is refused.

## 3. SD card backend

- [x] 3.1 `src-tauri/src/card.rs`: `card_plan`. Make the walk in `backup.rs` `pub(crate)` and reuse it. Parse `df` output (fixtures from 1.2; on failure, free space unknown). Tests in a temp folder pretending to be the card, with `test_support` libraries: Electronic layout `Cratekeeper/Electronic/Techno/2024/a.mp3`; Commercial without years; a playlist's track copied when its genre is not picked; unchanged files are neither copied nor removed (2 s tolerance); an unpicked genre's files are listed for removal; files outside `Cratekeeper/<Library>/`, and the other library's folder, are never listed; leftover `.cratekeeper-part` files are listed for removal; a card folder on the root's disk or not connected is refused with the spec's messages.
- [x] 3.2 `card_sync` (async) with the `card-progress` event: removes, copies through `.cratekeeper-part` + rename with the source mtime, writes `.m3u` (relative `../Genre/Year/file.mp3`, missing entries left out), and removes empty folders. Register it in `lib.rs`. Tests: a second sync copies 0 and removes 0; library files are byte-identical afterwards; a file that fails to copy (read-only target folder) is reported as "file: reason" and the others are synced; a sync whose card folder vanishes midway reports "The SD card is no longer connected. Synced n of m tracks."; a canonicalised path outside the card folder is never removed.

## 4. Cover art backend

- [x] 4.1 `track_cover` in `tags.rs` with a small base64 encoder. Tests: RFC 4648 vectors; an MP3 fixture with a front cover returns its mime and bytes; no picture returns `None`; a broken tag returns `None`, not an error; over 1 MB returns `None`.
- [x] 4.2 Add `track_cover` to `phone/calls.rs` as a read (incoming and genre folders). Tests: a paired phone gets the cover; a path outside the library is refused.

## 5. Queue player

- [x] 5.1 `src/library/queue.ts`: pure `start`, `next`, `previous` (3-second rule), `toggleShuffle(rng)` and `skip` with a three-in-a-row stop. Tests for: next track follows; end of list stops and keeps the last track; the filtered list order; the queue unchanged when the source list changes; shuffle plays each track once; shuffle off continues in list order; previous within and after 3 s; three skips stop.
- [x] 5.2 `src/library/player.ts`: one audio element (the phone's shared element from `usePhoneAudio`, now exported, or `new Audio()` on the Mac). Advance on `ended`, skip with the spec's messages ("Skipped <file>: not in the library any more." / "Skipped <file>: can't be played."), reuse `audioRecovery` for network errors, pause when another `<audio>` starts, stop on library switch, Media Session metadata and handlers, shuffle remembered in `localStorage`. Tests with a fake audio element: a trashed queued track is skipped with that message; a network error retries without skipping; another player starting pauses the queue; a library switch clears it; the Media Session `nexttrack` handler advances.
- [x] 5.3 `src/shell/NowPlaying.tsx` + CSS Module: cover, title, artist, waveform with click-seek (as in `TrackRow`), Previous / Play-Pause / Next / Shuffle, phone layout under the project's media query. Rendered in `App.tsx` while a queue exists. Test: the bar stays and keeps playing when the page changes; buttons call the player.

## 6. Library screen

- [x] 6.1 `TrackRow`: optional `onPlay` and `playing`. With them, no own audio, waveform or Preview. Tests: with `onPlay`, the row renders no `<audio>`; Unrated and Duplicates rows unchanged.
- [x] 6.2 `src/shared/covers.ts` (cache of 200, at most 3 loads at a time, only rows on screen) and a cover cell in Library rows and in the bar, with a placeholder. Tests: no cover shows the placeholder and no status; a failed load shows the placeholder; the cache returns without a second call.
- [x] 6.3 `LibraryPage`: the views By genre / Recently added / Playlists, play from a row starting a queue of the shown list, "Shuffle all", Space and ⌘←/⌘→ on Library. Recently added: 100 newest by `created_epoch` with the text filter. Tests: playing B in a filtered card queues B, D; Recently added order, limit and filter; empty library text; Shuffle all queues every shown track; the Playlists view hides genre cards.
- [x] 6.4 `src/library/playlists.ts` (pure add, already-in, remove, move up/down, rename, delete, create, missing marking) and the Playlists view and "Add to playlist" menu in rows. Save through `playlists_save`, and on a stale answer read again and show the message. Tests: "Added to Car." / "Already in Car."; a name taken shown; the delete confirmation text "Delete playlist Car? The tracks stay in the library."; a missing entry shown as "Not in the library any more" and skipped when played; after an undo of a trash it shows normally; a stale save reloads and shows the message; the views say "No playlists yet.".

## 7. SD card dialog

- [x] 7.1 `src/screens/library/CardSync.tsx`: "Sync to SD card…" on Library (Mac only), folder picker, genres (with years in Electronic) and playlists, "Check" → summary "Copies n tracks (x MB), removes k from the card. y MB free.", "Sync" disabled with "Not enough space on the card: … MB needed, … MB free." when it doesn't fit, progress in the status bar, the result "Synced n of m tracks. k failed: …". Choices saved per library in `localStorage`. Tests: offered in Electronic with years and in Commercial without; not rendered when `onMac` is false; choices restored; the summary text; disabled when full; a not-connected error shown and nothing called beyond `card_plan`.

## 8. Phone

- [x] 8.1 Phone layout for the view switch, the bar (fixed above the bottom nav, buttons at least 44 px) and the playlist editing at 375 px. Test: on the phone backend, Library offers the three views and playlist editing but no "Sync to SD card…".

## 9. Docs

- [x] 9.1 `README.md`: the Library section (views, queue player, shuffle, bar, lock screen and media keys, covers, Recently added, playlists in `playlists.json` and missing entries), the new section "Sync to SD card", and in the phone section "Away from home through a VPN that gives the phone a home address (e.g. UniFi)". Say that lock screen controls and media keys depend on the browser and the Mac (manual check 10.5).
- [x] 9.2 `npm run check` passes.

## 10. Manual checks

- [ ] 10.1 Manual: on the iPhone over the UniFi VPN on mobile data, play a playlist, lock the phone, and check that the next track follows and lock screen next/previous and the cover work.
- [ ] 10.2 Manual: on the Mac, play from Library, switch to Unrated and Settings, use the media keys and the bar; start Sort's player and check the queue pauses.
- [ ] 10.3 Manual: sync Electronic and then Commercial to a real SD card, play it on the MP3 player including an `.m3u` playlist, unpick a genre, sync again, pull the card out during a sync, then sync again.
- [ ] 10.4 Manual: look and feel of covers, the bar and the views in light and dark, on the Mac and on a 375 px phone.
- [ ] 10.5 Manual: on a real iPhone over plain HTTP to the Mac, with a throwaway page: confirm that swapping `src` on `ended` of the one shared element keeps playing with the screen locked, that Media Session shows title, artist and a `data:` artwork with working next/previous, and that the Tauri window's WKWebView routes the Mac's media keys to Media Session. Write the results into design.md (drop "unverified", or record the fallback). The player is built with the fallbacks from design.md either way.
