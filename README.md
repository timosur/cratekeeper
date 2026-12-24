# Cratekeeper

Keyboard-first macOS app for DJs who play both digital and vinyl:

- **Sort** new tracks from `00 New` (or `00_NEW_IN`) into `Genre/Year` folders and file them into your rekordbox library as a Genre folder with one playlist per year.
- **Add vinyl**: look up a record on Discogs and turn each track into a short MP3 snippet tagged with the record's ID (`[VINYL 000123-A1]`), so your vinyls are sorted the same way and you can find the record on the shelf straight from the CDJ.

Cratekeeper was called Genre Sorter up to v0.5.0.

![Cratekeeper: incoming tracks on the left, the loaded track with BPM, key, time and target year in the middle, colour-coded genre pads below, track info on the right](docs/screenshot.png)

## Install

1. Open the [latest release](https://github.com/timosur/cratekeeper/releases/latest) and download the `.dmg` for your Mac:
   - `aarch64` for Apple Silicon (M1 and later)
   - `x64` for Intel
2. Open the `.dmg` and drag **Cratekeeper** into **Applications**. Updating from Genre Sorter? Delete the old `Genre Sorter.app`; your settings carry over.
3. The app is not signed by Apple, so macOS blocks it on first launch. Allow it once in Terminal:

   ```bash
   xattr -dr com.apple.quarantine "/Applications/Cratekeeper.app"
   ```

   Or try to open it once, then click **Open Anyway** under **System Settings → Privacy & Security**.

## Library layout

```text
<library root>/
├── 00 New/            # incoming tracks (or 00_NEW_IN)
├── House/
│   ├── 2019/
│   └── 2024/
└── Techno/
    └── 2023/
```

The library root defaults to `~/Music/Library/Electronic`. To use another folder, click the **Root** path at the top and pick it; the app remembers it. If neither has a `00 New` folder, the app looks in the folders above where it was started.

Folders starting with `_` or `.` are never treated as genres.

## Features

- Waveform preview with play/pause
- Queue from the incoming folder, with filtering and sorting
- Read-only track info panel with the core fields and every tag found in the file
- Genre target via fuzzy search, genre tag suggestion and quick slots `1`–`9`
- Move into `Genre/Year`. The year comes from the track's year tag; you can override it by typing a year, clicking **Current year**, or clicking **Find** and picking a MusicBrainz result (it searches by the title and artist tags, retrying if MusicBrainz is busy, and opens a Google search when tags are missing or nothing is found). **Reset** goes back to the tag year.
- Star rating (1–5) saved into the file's tags (MP3 only). An MP3 needs a rating before it can be moved; other formats can't store one and move without. Click the current star count again to clear it.
- Conflict handling per track: skip, rename or overwrite
- Undo the last move
- Light and dark mode: **Auto** follows macOS, or switch to **Light** / **Dark** in the header
- **Write to Rekordbox DB**: see below
- **Export Rekordbox XML**: writes `<library root>/rekordbox.xml` for rekordbox's XML import

## Write to Rekordbox DB

Writes straight into rekordbox's own library database (`master.db`), which [rbxport](https://github.com/chrisle/rbxport) also uses:

- Adds every track under `Genre/Year` to the collection.
- Creates a folder per genre with one playlist per year, ordered oldest to newest, and adds each track to its year playlist.
- Keeps a `★ Alltime Favs` playlist at the top of each genre folder with that genre's 5-star tracks. A track's stars are copied from the file when it is first added; after that the rating in rekordbox/rbxport counts, so rate or un-favourite sorted tracks there and export again.
- Deletes year playlists whose `Genre/Year` folder is gone or empty. Playlists you made yourself and smart playlists are left alone.
- Running it again only adds what is new.

Before you click it:

- **Quit rekordbox.** The write is refused while rekordbox is running.
- If rbxport is open, reload its library afterwards.
- `master.db` is backed up to `<library root>/_BACKUP_ORGANIZE/rekordbox-db` before the first write (the last 5 are kept).
- Tracks are added without analysis (beatgrid, key, waveform). Analyze them in rekordbox or rbxport before exporting to USB.
- A track moved on disk after it was added shows up a second time at its new path.

## Hotkeys

- `Space`: play/pause selected track
- `←` / `→`: seek back/forward 10 seconds
- `N` / `P`: next/previous track
- `Enter`: move selected track into the first quick slot genre
- `1`–`9`: move selected track into that quick slot genre
- `Delete` / `Backspace`: delete selected track (moved to `_BACKUP_ORGANIZE/_TRASH` if it cannot be deleted)
- `Cmd/Ctrl+Z`: undo last move

Hotkeys are ignored while typing in a text field.

## Development

Needs Node.js and a recent stable Rust toolchain.

```bash
npm install
npm run tauri:dev
```

Tests (`RBXPORT_TEST=1` stops them from writing to your real rekordbox library):

```bash
cd src-tauri && RBXPORT_TEST=1 cargo test
```

Build the app and install it into `/Applications`:

```bash
npm run export:app
```

## Releasing

Push a version tag; the `release` workflow builds the app for Apple Silicon and Intel and publishes the `.dmg` files as a GitHub Release:

```bash
git tag v0.2.0
git push origin v0.2.0
```

Set the same version in `src-tauri/tauri.conf.json` first; it is used in the file names.

## License

GPL-3.0-or-later, see [`LICENSE`](LICENSE).

The rekordbox database access uses crates from [rbxport](https://github.com/chrisle/rbxport) (`rbl-db`, `rbl-core`, `rbl-anlz`), which are GPL-2.0-or-later and used here under GPL-3.0-or-later. The source for each release is this repository at its tag; `src-tauri/Cargo.lock` pins the exact rbxport commit.
