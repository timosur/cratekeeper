# Design

## Context

- `LibraryPage.tsx` renders one `GenreCard` per genre (10 rows per page) and `TrackRow` with `onDemand`: each row mounts its own `<audio>` and waveform once the user presses Preview. A row's `onPlay` pauses every other `<audio>` in the document.
- On the phone, iOS only lets an element the user has started play again by itself. `usePhoneAudio.ts` therefore keeps one `HTMLAudioElement` for all of Sort, and `audioRecovery.ts` handles a lost connection.
- `App.tsx` renders the screen for `page`. Sort stays mounted behind the others; Library does not. Settings like the backup folder live in `localStorage`.
- Phone access serves audio at `/api/audio?path=` and runs the calls listed in `phone/calls.rs`, with made-up paths (`/electronic/...`) that become files only through `paths::file`. The phone's root for a library is its made-up folder, so a path *relative to the root* is the same on Mac and phone.
- Vinyl drafts already use a `revision` field checked under `lock_drafts()` to refuse a save from a stale device (`vinyl/drafts.rs`).
- `backup.rs` mirrors the library onto another volume: a same-disk check by `dev()`, `TIME_TOLERANCE` of 2 s, a walk that skips `._*` and `.DS_Store`, and a `backup-progress` event.
- `TrackInfo.created_epoch` is the file's birth time (falls back to mtime). It is already sent with every library track.
- `lofty` 0.21 is a dependency and reads embedded pictures.

## Goals / Non-Goals

**Goals:**
- One queue player for the window and for the phone that keeps playing across screens and with the phone locked.
- Playlists stored in a plain file per library, safe against two devices and against a crash halfway through a save.
- A card sync that can only ever delete inside its own folder on the card.

**Non-Goals:**
- Offline playback on the phone, HTTPS, or a service worker.
- Moving playlist entries along with moved files.
- Resizing covers, or caching them on disk.

## Decisions

### Queue player state lives in the shell, not on Library
A new `src/library/player.ts` holds the queue (list of `{ path, label, artist, title }`, the index, the shuffle order) and one audio element: on the phone the same element `usePhoneAudio` uses (exported as `phoneElement`), on the Mac a module-level `new Audio()`. `App.tsx` renders a `NowPlaying` bar (`src/shell/NowPlaying.tsx`) under the screens whenever a queue exists, and clears the queue when the library changes (same place playback stops today).
- Why: Library unmounts when the user switches screens, and the spec wants playback to go on. One element on the phone is what keeps `ended → next src → play()` working on iOS with the screen locked.
- Alternative: keep Library mounted like Sort. That keeps a 10,000-row page alive behind every screen, and still needs a shared element on the phone.
- Other players pausing it: the existing `onPlay` in `TrackRow` pauses every `<audio>` in the document. The queue element on the Mac isn't in the document, so `player.ts` listens for `play` events on the document in the capture phase and pauses itself when another element starts. On the phone, Sort and the queue share the element: starting Sort's player replaces the source, and the queue is marked paused. Tapping play in the bar reloads the queue's track.
- `audioRecovery.ts` gets reused as it is, with `reachable` and `load` bound to the queue element, so a lost connection over VPN retries instead of skipping (spec "Mac can't be reached"). A skip is only for `MEDIA_ERR_SRC_NOT_SUPPORTED`/`DECODE`, or a 404 found by the recovery's reachability check. After three skips in a row it stops.
- Shuffle: the queue keeps `order: number[]`. Turning shuffle on puts the current index first and a Fisher–Yates of the rest after it. Turning it off sets the order back to list order and continues after the current track. Pure functions in `src/library/queue.ts` with tests: `next`, `previous` (3-second rule), `shuffle(rng)`, `skip`.
- Waveform in the bar: `track_waveform` and `drawBands` as in `TrackRow`, so `NowPlaying` follows TrackRow's markup (`wave`, `wave-played`).

### Library rows play through the queue
`TrackRow` gets an optional `onPlay?: () => void` and `playing?: boolean`. With `onPlay` it renders only the play button and its info/action, with no waveform, no `<audio>` and no Preview button. Duplicates and Unrated don't pass it and keep their behavior. `GenreCard`, Recently added and a playlist each pass `onPlay={() => player.start(list, index)}`, where `list` is the shown (filtered) entries at that moment. The queue copies the list, so later filtering doesn't change it.

### Views on Library
A segmented control at the top of Library (`By genre | Recently added | Playlists`, three `ghost` buttons with `aria-pressed`, styled in `LibraryPage.module.css`) next to the text filter. Genre and year selects only show for "By genre". "Shuffle all" sits next to them and starts a shuffled queue of every entry `groupByGenre` returns.
- Recently added: `entries` sorted by `created_epoch` descending, first 100, then the text filter. One card in the `GenreCard` style with the genre shown in each row's facts. Pages of 10 as elsewhere.
- Empty, loading and error states: "Reading the library…" as now; "No sorted MP3s in the library yet."; "No playlists yet." with "New playlist"; the playlists file error shown in the view.
- Keyboard: the bar's buttons are plain buttons. Space toggles play/pause on Library when focus is not in a text field (`useSpaceToggle` from vinyl already does this). ⌘→ / ⌘← mean next/previous on Library.

### Cover art: `track_cover` returns base64
`tags.rs` gets `track_cover(path) -> Result<Option<Cover>, String>` with `Cover { mime, data }`, where `data` is base64 of the first front cover (or first picture) that lofty finds. `None` when there is none, when it can't be read, or when it is over 1 MB (so a list doesn't pull megabytes). The frontend builds a `data:` URL and keeps up to 200 in a `Map` (`src/shared/covers.ts`) so paging back doesn't fetch again. It loads only for rows on screen, with the same IntersectionObserver-and-delay pattern and the limit of 3 at a time that `TrackRow` uses for waveforms.
- Why base64 over a new `/api/cover` route plus a Tauri protocol: `call` already works the same on both devices. A route would need a second path on the Mac.
- Base64 is about 15 lines in `tags.rs` with a test against known vectors. No new crate.
- Phone: `track_cover` is added to `calls.rs` as a read, with `Place::Genre` and `Place::Incoming`, like `track_waveform`.
- Media Session artwork takes the same `data:` URL (unverified on iOS Safari over plain HTTP; manual check 10.5 checks it, with the fallback of no artwork).

### Playlists: one JSON file with a revision, under its own lock
`src-tauri/src/playlists.rs`:
- File `<root>/playlists.json`: `{ "revision": 3, "playlists": [{ "name": "Car", "tracks": ["Techno/2024/a.mp3", …] }] }`. Paths are relative to the root and use `/`.
- `playlists_load { library, root } -> { revision, playlists }`: `revision: 0` and no playlists when the file is missing. A parse error is an `Err("playlists.json can't be read: …")`.
- `playlists_save { library, root, revision, playlists } -> { revision, playlists }`: under `lock_playlists()` (a `Mutex` like `lock_drafts`) it reads the file. If its revision is not the given one, it returns the stale message and the frontend reloads. If the file can't be parsed, it refuses. Then it validates: names 1–100 chars, no `/` or `\`, unique case-insensitively; each track relative, without `..`, `.` or empty segments, not absolute; at most 1,000 playlists and 10,000 tracks each, since a phone is untrusted. It writes `playlists.json.tmp`, `sync_all`, renames it over the file, and returns `revision + 1`.
- Why the whole list per save: every UI action (add, remove, move, rename, delete, create) is a pure function on the list in `src/library/playlists.ts` (tested). One command and one revision check cover all of them. Per-operation commands would multiply phone calls for no benefit at this size.
- Missing entries: the frontend marks an entry missing when no library entry has that path (`data.library` already lists every MP3). No file check per entry is needed.
- Phone: `playlists_load` (read) and `playlists_save` (a change that takes no file lock) are added to `calls.rs`. The root comes from `open_library`, as for other calls, never from the request. Track paths are validated as above and never opened by the save. Playing goes through `/api/audio`, whose `paths::file` already keeps the phone inside the library.
- `playlists.json` in the root: discovery only lists folders as genres, and `library_files` only takes media files, so the file is ignored by scan, duplicates and export (task 2.1 adds a test). The NAS backup copies it, being a file below the root.
- Stopping halfway: the rename is atomic, so the file is old or new. A `.tmp` left behind is overwritten by the next save. Undo: deleting a playlist asks first. There is no undo for playlist edits, which only change the list and never a music file.

### SD card sync: `card.rs`, plan then sync
`src-tauri/src/card.rs`:
- `card_plan { library, root, card, genres, playlists } -> Plan { copy: [rel], copy_bytes, remove: [rel], free_bytes, playlists: [{ name, lines }] }`. `genres` is a list of selected `Genre` or `Genre/Year` prefixes, matched against a track's location. The wanted set is the tracks under the picked prefixes plus every existing track of the picked playlists. The card folder is `<card>/Cratekeeper/<Electronic|Commercial>`. It walks that folder with the `files_below`-style walk (made `pub(crate)` in `backup.rs` and reused), compares size and mtime with `TIME_TOLERANCE`, and lists in `remove` the files on the card that are not wanted. That includes leftover `*.cratekeeper-part` files, plus `.m3u` files in `Playlists/` for playlists no longer picked. Free space comes from `/bin/df -k <card>`, with its output line parsed (`libc`'s `statvfs` would need a new direct dependency), like `backup.rs` shells out to `/bin/date` (unverified output format on exFAT/FAT32 cards; task 3.1 checks it).
- `card_sync` (async command, same arguments) makes the plan again and does it: removes first (frees space), then copies each file to `<name>.cratekeeper-part` and renames it, setting the mtime from the source (`File::set_modified`, std). Last it writes the `.m3u` files (`#EXTM3U`, `#EXTINF:<secs>,<artist> - <title>`, the relative path with `/`) the same way, then removes empty folders in the card folder. It emits `card-progress` like `backup-progress` and returns `{ copied, removed, failed: ["file: reason"] }`.
- Safety:
  - Every path it removes or writes is `card_dir.join(rel)`, with `rel` taken from its own walk or from library-relative paths that `library_files` produced. Before any removal it checks that the path starts with `card_dir` once made canonical.
  - The card must exist (`fs::metadata`) and sit on a different `dev()` than the root, with the messages from the spec. `card_dir` is never the root or inside it.
  - It runs without `lock_files`: it only reads library files. A file moved meanwhile fails to copy and is reported, so the next sync fixes it.
- Card pulled out: the first I/O error whose `fs::metadata(card)` also fails ends the sync with "The SD card is no longer connected. Synced n of m tracks." Other errors are per file.
- FAT names: the OS returns an error for bad characters, which is reported per file. No renaming (shortcut, noted in the code).
- Stopping halfway: library files are only read. On the card, a file is whole or a `.cratekeeper-part`, and the next plan removes the latter. There is nothing to undo in the library, and the user can delete the `Cratekeeper` folder on the card.
- UI: `src/screens/library/CardSync.tsx`, a dialog in the style of the vinyl `PrintStickers` panel (a card with a checklist). It holds the folder (`pickFolder`), genres with expandable years in Electronic, and playlists. "Check" calls `card_plan` and shows the summary, "Sync" runs `card_sync`, with progress in the status bar like the backup. While the plan is loading it says "Checking the card…". Errors show in the dialog. It is rendered only when `onMac`, and the choices are saved in `localStorage` under `cardSync.<library>`. "Sync" is disabled while copy bytes exceed free bytes.
- Why plan and sync as two commands, with sync planning again: the summary is what the user agrees to. Planning again at sync time keeps it right if the library changed in between, and only ever narrows what gets removed to files that really are not wanted.

### Lock screen
`player.ts` sets `navigator.mediaSession.metadata` (title, artist, album, artwork `data:` URL when loaded) and the action handlers `play`, `pause`, `previoustrack`, `nexttrack`, `seekto`, when `'mediaSession' in navigator`. On the Mac, WKWebView forwards these to Now Playing and the media keys (unverified, manual check 10.5). Without it, the bar still works.

## Risks / Trade-offs

- [iOS may not continue to the next track in the background, or may hide Media Session controls, over plain HTTP] → Manual check 10.5 on a real iPhone; the player is built with the fallback either way. Fallback: the same element with `src` swapped on `ended`, the pattern iOS allows. If artwork fails, leave it out.
- [WKWebView in Tauri may not route media keys to Media Session] → Checked in manual check 10.5. If not, the bar's buttons still work, and the spec's "Media key on the Mac" scenario becomes a known gap in the README.
- [Base64 covers enlarge each answer by a third] → 1 MB cap, only visible rows, cache of 200.
- [Playlists go stale when tracks move] → Shown as missing rather than silently dropped. Re-adding is a tap.
- [`df` output differs per file system] → Parse the last line's 4th column, with a test on recorded output for exFAT and FAT32. On failure, show "free space unknown" and still allow the sync.
- [Two Macs syncing the same card] → Not handled. The plan made again at sync time makes it converge.

## Migration Plan

Nothing to migrate: without `playlists.json` a library has no playlists. Rollback: an older version ignores `playlists.json` and the card folder.
