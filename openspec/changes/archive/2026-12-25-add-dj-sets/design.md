# Design

## Context

See proposal.md for why. What shapes the approach:

- `discover_genres` (`library.rs`) decides what is a genre. Sort, Unrated, Duplicates, both exports and the phone's Library list follow it. Only `library_files` (`vinyl/mod.rs`) walks every top-level folder that doesn't start with `_` or `.`; the Library list (`library_mp3s`) and the SD card plan use it.
- The SD card plan picks by path prefix (`Genre` or `Genre/Year`), so `01 Sets/2024` already works there.
- `write_mp3_rating` (`tags.rs`) is the only tag writer that keeps every other frame and swaps in a complete new file. It is MP3 only.
- The now-playing bar plays a queue and seeks by fraction; a track always starts at 0:00.
- A phone's path becomes a file only through `paths::file`, which names the places it accepts.
- `add-auto-mix` is being built at the same time. It changes `player.ts` and `NowPlaying.tsx`, and leaves tracks over 15 minutes and the last track of a queue unblended.
- The user's two sets are 320 kbit/s MP3s without tags: one of 60 minutes (143 MB) and one of about 3 h 38 min (524 MB). `write_mp3_rating` holds the whole file in memory twice, which is fine for a track but over 1 GB for that set.

## Goals / Non-Goals

**Goals:**
- One place for everything about a set: the MP3 itself. Reuse the safe tag writer, moves, trash, undo, player and SD card sync.

**Non-Goals:**
- A database or index of sets, or a second player.

## Decisions

### Where sets are
- **`01 Sets` joins `SKIP_TOP_LEVEL`** as the constant `SETS_DIR`. That one line takes it out of the genres everywhere, for both libraries, and `create_genre` refuses it with its existing message. `library_mp3s` additionally leaves it out. `library_files` stays as it is, because the SD card needs the sets. Alternative: `_SETS`, which every scan skips already; the user's folder is `01 Sets`, and the card sync would have needed a special case.
- **Filed means: directly in `01 Sets/<four digits>/`.** Everything else below `01 Sets` is "To file". No flag is stored.

### What is stored: ID3 tags only
| Detail | Frame |
|---|---|
| Name | `TIT2` |
| Who played | `TPE1` |
| Event | `TALB` |
| Style | `TCON` |
| Date | `TDRC`, `2024-11-22` |
| Track list | `USLT` (lyrics), as entered |
| Stars | `POPM`, as for tracks |

Details move, get backed up and get copied to the card with the file, and other players show them. lofty 0.21.1, the pinned version, has all of these frames (checked in its source). Alternative: a `sets.json` like `playlists.json`; it loses its link when a file is renamed in Finder. Chapter frames (`CHAP`) were left out: lofty 0.21.1 has no type for them. The cost is that saving a track list rewrites the whole file, up to about 500 MB for the user's sets, and the next backup and card sync copy it again.

### Backend: `src-tauri/src/sets.rs`
- `list_sets(root) -> Vec<SetEntry>`; `SetEntry { track: TrackInfo, date: Option<String>, track_list: String, filed: bool }`, with `track.tags` left empty. A missing `01 Sets` gives an empty list; a folder that can't be read is an error, not an empty list.
- `add_sets(root, paths) -> AddedFiles`: `add_file` from `intake/files.rs` with `01 Sets` as the target folder, for `.mp3` only.
- `save_set(root, path, details) -> String` (the new path); `details` holds date, name, event, style, players and track list, saved together so that one save is one rewrite.
- `write_mp3_rating` is split: `rewrite_id3(path, change)` keeps the reading, the tag dump and the swap; rating and set details are two callers. It now holds only the tag in memory and streams the audio from the old file into the new one. Tracks are written the same way, so their existing tests cover it. Measured (release build, Apple M2, internal SSD): rating a generated 500 MB MP3 took 0.32 to 0.47 s over three runs; peak resident memory was 11 MB, against 10 MB for the same test binary doing nothing.

`save_set`, in this order:
1. The path must be an MP3 below `<root>/01 Sets`. Date (a real calendar day), name (not empty) and track list length are checked. The file name comes from `safe_file_name`; a name over 200 bytes is refused with "The name is too long."
2. For a set to file: read the size twice, one second apart, before taking the lock. If it differs, answer "This file is still being copied. Try again when it is done."
3. Take `lock_files`. If another file is at the target (`is_taken`), refuse. There is no overwrite and no conflict dialog, since the user can just change the name.
4. Write the tags (new file, then swap).
5. Move with `move_as_planned`, which never replaces a file.

**Stopped halfway:** after 4 the recording is whole at its old place with its new tags. It is listed there, and the suggestion comes from the tags, so saving again finishes the job. **Undo:** the frontend pushes the existing `{from_path, to_path}` step when the path changed. Tags aren't restored: the stack would have to keep old values for a mistake the user can correct in the form.

### Suggestions: `src/screens/sets/suggest.ts`
A pure function of file name, tags and modification time. With a full date in `TDRC` it uses the tags. Otherwise it looks for `YYYY-MM-DD` or `DD-MM-YY(YY)`, separated by `-`, `.` or `_`, that is a real day, removes it and trims separators around the gap. Two-digit years are 20xx. "Add sets…" copies through `copy_to_partial`, which keeps the modification time, so the fallback date also works for them. A recorder's clock can be wrong, which is why the form says to check it.

### Track list: `src/screens/sets/trackList.ts`
Text in, lines out: optional number, optional time (bracketed or not), then "Artist - Title" split at the first ` - `, ` – ` or ` — `, since pasted lists often have the long dashes. Parsing happens only for display, so a better parser later also helps old sets. The playing line is the last one whose time is not after the current position.

Library matches use the rules of `match.ts`. Its index is changed to also give the track's path, which "Save as playlist" needs; the folder answer for Get music stays the same. Nothing about a match is stored, so it stays right when tracks move. `playlists.ts` gets one function that makes a playlist with tracks.

### Listening
- **A set plays as a queue of one.** Nothing follows it, and auto mix has nothing to blend.
- **`QueueItem` gets an optional `startAt`** in seconds, applied once at `loadedmetadata`, where the player already restores a position after lost audio. "Previous" loads the track without it, so it starts from 0:00. A set that is renamed while it is loaded, by a save or an undo, is loaded again from its new path at the same place. A click on a line seeks if the set is loaded, else it starts the set with `startAt`.
- **Positions** are in `localStorage` as `{ path below the root: seconds }`, written every 5 seconds while a set plays and on pause; removed within the last 30 seconds. The listener is mounted next to the bar, because sets keep playing on other screens. A save that changes the path moves the entry; an undo or a rename in Finder loses it.
- **`known`**, the list the player checks before playing, becomes library plus sets, or null while either isn't read. Otherwise every set would be skipped as "not in the library any more".

### Waveforms of long sets
Drawing takes about a minute for a set of several hours (measured in task 4.4), and would do so at each play. `overview` therefore keeps its result for files over 50 MB in the app's cache folder (`~/Library/Caches/<app identifier>/waveforms/`), one small file each. The name comes from the length of the audio after the ID3 tag and a hash of its first 64 KB, so ratings, details and renames keep it valid. A failure to read or write there is ignored and the overview is computed. One lock around computing a long file makes a second request wait and then find the result. Alternative: memory only; it would cost the minute again after each start. Entries are never removed: about 4 KB each.

### Phone
`Place::Set` in `paths.rs`: below `01 Sets`, Electronic only, with that folder as the base a link must not leave. Audio, waveform, cover, `set_track_rating` and the undo of a rating accept it; move, trash and back to sorting don't. `list_sets` joins the read calls. `save_set` and `add_sets` are not listed, so they are refused. `tell` already reports a change there as `sorted`; the window then also reads the sets again.

### Screen
Follows Library: `page-head`, a filter row, one card per year with rows, `RatingStars`, `keepKeyOnButton`, Space and `⌘←`/`⌘→` through `useLibraryKeys`.

- **Top:** text filter, and "Add sets…" on the Mac.
- **"To file" card**, only when there is something to file: each row has the file name, length and size, "Play" and "Delete", and a form with date (`<input type="date">`) and name filled in, event, style and who played from the file's tags (empty without them), and "Save". Event, style and who played offer earlier values through a `<datalist>`; style also offers the genres.
- **Year cards:** date, name, event, style, who played, length, stars, "Continues at 42:10", "Play", "Track list", "Edit", "Delete". "Track list" opens the lines under the row; "Edit" opens the same form as filing plus a text area for the track list, with "Save" and "Cancel". `Esc` cancels. One form is open at a time.
- **Badge** on the Sets icon: how many are to file, on the Mac.
- **States:** "Reading the sets…", the empty and no-match texts from the spec, and errors in the status bar while the list read before stays. While a save runs, the form is disabled and says "Saving…", because rewriting a long set takes a moment.
- **Phone:** the same cards, one column under the existing breakpoint, without the forms and Mac-only buttons.

`useLibraryData` loads the sets with the library, only in Electronic. `rateLibraryTrack` and `deleteLibraryTrack` are reused: they look up the stars in library and sets, and read the sets again afterwards.

## Risks / Trade-offs

- [`01 Sets` is reserved in Commercial too: an existing genre of that name would disappear and leave rekordbox at the next export] → The user's Commercial has none (checked). README names the reserved folder.
- [Rating or saving a set rewrites the whole file and needs that much free disk space for a moment] → Streamed, so memory stays small; a full disk leaves the original in place. Task 1.3 measures it with a 500 MB file.
- [The waveform decodes the whole set each time it is played] → It is loaded beside playback, which doesn't wait for it. Task 4.4 measures a 4-hour set; if it takes over 10 seconds, the user is asked whether to keep the result in a cache. Measured (release build, Apple M2, internal SSD, one run): a generated 4-hour, 320 kbit/s MP3 (551 MB) took 64.6 s. The user chose to keep the result, see "Waveforms of long sets".
- [A file copied by Finder could pause for over a second and pass the size check] → The source of that copy is still there; the library copy would be cut short and visibly too short.
- [Track names written differently don't match] → The line says "Not in library"; no fuzzy matching, for the reason given in `match.ts`.
- [Conflicts with `add-auto-mix` in `player.ts` and `NowPlaying.tsx`] → This change is built on `main` without it, by the user's choice. Changes to those files stay small; whichever is merged second makes `startAt` and the position listener follow auto mix's deck.
