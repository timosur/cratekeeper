# Cratekeeper

A macOS app for DJs who play both digital and vinyl. It sorts new music into genre folders with a few keys, keeps your records in the same library, and writes it all to rekordbox.

**[cratekeeper.eu](https://cratekeeper.eu)**

![A tour of Cratekeeper: Library, playlists, sorting a track with one key, duplicates, missing ratings, adding a vinyl, the vinyl collection, stickers, Get music, DJ sets, settings and the export to rekordbox](docs/tour.gif)

- **Sort** new tracks: listen, rate, press a number, and the file is in its `Genre/Year` folder.
- **Library**: browse, play and rate your music, make playlists, find duplicates.
- **Vinyl**: look up a record on Discogs and record a snippet of each track. It shows up on the CDJ with the record's number, which you also print on a sticker for the sleeve.
- **rekordbox**: one click writes a folder per genre with a playlist per year.
- **Get music**: see which tracks of a Spotify playlist you lack and where to buy them.
- **DJ sets**: keep your recordings by date, with clickable track lists.
- **Phone**: sort and listen from your phone's browser while the files stay on the Mac.
- **Copies**: back up to a NAS, or sync a selection to an SD card.

Your music stays ordinary files in ordinary folders. Deleted tracks go to a trash folder.

**[Read the guide](docs/guide.md)** for every feature and all [hotkeys](docs/guide.md#hotkeys).

## Install

1. Download the `.dmg` from the [latest release](https://github.com/timosur/cratekeeper/releases/latest): `aarch64` for Apple Silicon (M1 and later), `x64` for Intel.
2. Drag **Cratekeeper** into **Applications**.
3. The app is not signed by Apple, so allow it once in Terminal:

   ```bash
   xattr -dr com.apple.quarantine "/Applications/Cratekeeper.app"
   ```

Adding vinyl also needs `brew install ffmpeg` and a free Discogs token.

Coming from Genre Sorter (up to v0.5.0)? Delete the old app; your settings carry over.

## Start

1. Put new tracks into `~/Music/Library/Electronic/00 New`, or choose another folder under **Settings** (`⌘,`).
2. Open **Sort** (`⌘2`), rate a track with the stars and press `1`–`9` to file it under a genre.
3. Quit rekordbox and click **Write to Rekordbox DB**. Its database is backed up first.

```text
Electronic/
├── 00 New/          # incoming tracks
├── House/
│   └── 2024/
└── Techno/
    └── 2023/
```

A second library, **Commercial**, holds wedding and party music in plain genre folders without years.

## Development

Needs Node.js and a recent stable Rust toolchain.

```bash
npm install
npm run tauri:dev      # run the app
npm run check          # everything CI checks
npm run export:app     # build it into /Applications
npm run release 0.7.0  # release a version
```

How the code is laid out and how changes are made: [`AGENTS.md`](AGENTS.md).

## License

GPL-3.0-or-later, see [`LICENSE`](LICENSE).

The rekordbox database access uses crates from [rbxport](https://github.com/chrisle/rbxport) (`rbl-db`, `rbl-core`, `rbl-anlz`), which are GPL-2.0-or-later and used here under GPL-3.0-or-later. The source for each release is this repository at its tag; `src-tauri/Cargo.lock` pins the exact rbxport commit.
