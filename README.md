# Cratekeeper

Keyboard-first macOS app for DJs who play both digital and vinyl:

- **Sort** new tracks from `00 New` (or `00_NEW_IN`) into `Genre/Year` folders and file them into your rekordbox library as a Genre folder with one playlist per year. A second library, **Commercial**, does the same for wedding and party music with plain `Genre` folders.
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

There are two libraries. Switch between them at the top; every screen, export and backup works on the active one, and the app opens with the one you used last.

```text
Electronic/                Commercial/
├── 00 New/                ├── 00 New/      # incoming tracks (or 00_NEW_IN)
├── House/                 ├── Pop/
│   ├── 2019/              │   └── Falco - Der Kommissar.mp3
│   └── 2024/              └── Schlager/
└── Techno/
    └── 2023/
```

- **Electronic** sorts into `Genre/Year` and defaults to `~/Music/Library/Electronic`. If that has no incoming folder, the app looks in the folders above where it was started.
- **Commercial** sorts into `Genre`, without years, and defaults to `~/Music/Library/Commercial`. Files in subfolders of a genre count as that genre; linked folders (symlinks) are skipped.

To use another folder, switch to the library and choose it under **Settings** (`⌘,`); the app remembers one per library. The two folders must not be the same or lie inside each other. If a library has no incoming folder, the app offers to create `00 New` and writes nothing until you confirm.

Folders starting with `_` or `.` are never treated as genres.

## Features

- **Library** (`⌘1`, the start screen) lists every sorted MP3 in the library, grouped by genre with 10 tracks per page. Filter by genre, year (Electronic only) or text at the top, or by text within one genre; **Preview** plays a track and draws its waveform (click it to jump), and Delete moves it to `_BACKUP_ORGANIZE/_TRASH`. Click the stars in a row to rate the track (the current star count clears it); `⌘Z` brings back the previous stars. Tracks already in rekordbox keep the rating they have there. If a track sits in the wrong genre, **Back to sorting** in its row moves it to the incoming folder, as on Unrated (see below).
- Waveform preview with play/pause
- Queue from the incoming folder, with filtering and sorting
- Read-only track info panel with the core fields and every tag found in the file
- Genre target via quick slots `1`–`9`, the first nine genres in alphabetical order
- Move into `Genre/Year`, or `Genre` in Commercial, which needs no year. In Electronic the year comes from the track's year tag; you can override it by typing a year, clicking **Current year**, or clicking **Find** and picking a MusicBrainz result (it searches by the title and artist tags, retrying if MusicBrainz is busy, and opens a Google search when tags are missing or nothing is found). **Reset** goes back to the tag year.
- Star rating (1–5) saved into the file's tags (MP3 only). An MP3 needs a rating before it can be moved; other formats can't store one and move without. Click the current star count again to clear it.
- **Unrated** (`⌘4`) lists sorted MP3s that have no star rating, one at a time: listen, click the stars or press `1`–`5`, and the next one follows. Tracks already in rekordbox keep the rating they have there. If the genre doesn't fit, **Back to sorting** moves the track to the incoming folder, where you rate and sort it again on Sort; `⌘Z` puts it back in its genre folder. A file of the same name there is kept and the moved one gets a number (`x (1).mp3`). If the track is already in rekordbox, sort it again before the next export: an export while it waits in the incoming folder removes it from rekordbox, cues included, and a numbered file is added as a new track.
- Conflict handling per track: skip, rename or overwrite. A file is only replaced if you chose to overwrite it: if one of that name appears in the target folder after the app checked, nothing is moved and the app says "A file with this name has just appeared in the target folder. Try again."
- Moves, trash, ratings, undo and rekordbox exports run one after the other. The window stays usable while one waits, for example for a copy to another disk; the two export buttons are disabled while an export runs
- **To Commercial** in Electronic, **To Electronic** in Commercial (under Actions on Sort) moves the selected incoming track into the other library's incoming folder, also on another disk. It needs no rating or year, and the file's tags and stars stay as they are. A file of the same name there is kept and the moved one gets a number (`x (1).mp3`). Moving one track of a vinyl record splits the record over both libraries; each library's **Vinyls** screen then shows its part. While a move to another disk runs, that track can't be sorted, rated or deleted on Sort or Library, and no second move to the other library starts.
- **Duplicates** (`⌘3`) lists sorted tracks that are in the library more than once: files with the same name (case ignored) in more than one `Genre/Year` folder, in Commercial in more than one genre, and files with the same artist and title tags (case and surrounding spaces ignored) that are each at most 2 seconds longer than the shortest of them, in any format and also within one folder. Files without an artist, title or readable length are matched by name only. The two libraries are not compared with each other. Before it trashes a copy, the app checks again; if the copies have changed since they were listed, nothing is trashed and the list is updated. It resolves one duplicate at a time: until it is done, further **Keep** clicks are ignored, and deleting on Library and `⌘Z` are refused. Each copy shows its file name. Cues in rekordbox belong to one copy: if you keep a copy with another file name, they are lost at the next export.
- Undo the last move, or a rating made on Library or Unrated; each library has its own undo history while the app is running. If the moved file is no longer there, the app says so and drops that step, so you can still undo the ones before it. A move to the other library is undone from the library the track came from
- Light and dark mode: **Auto** follows macOS, or switch to **Light** / **Dark** in the header
- **Vinyls** (`⌘5`) lists every vinyl record in the library; **Add vinyl** (`⌘6`): see [Add vinyl](#add-vinyl). **Print stickers** on the Vinyls screen: see [Print stickers](#print-stickers).
- **Get music** (`⌘7`) shows which tracks of a Spotify playlist the library still lacks and where to buy them, see [Get music](#get-music)
- Counters on the screen icons show what is left to do: tracks to sort, duplicates, unrated tracks and vinyl drafts
- **Write to Rekordbox DB**: see below
- **Export Rekordbox XML**: writes the active library to `<library root>/rekordbox.xml` for rekordbox's XML import, with the same folders and playlists as below but without `★ Alltime Favs`
- **Back up**: copies the active library to a NAS file share, see [Back up to a NAS](#back-up-to-a-nas)

## Get music

Paste the link of a Spotify playlist and click **Load**: the screen lists its tracks in playlist order with artists, title and length, and says how many are not in the library. No Spotify login is needed, so the playlist has to be one Spotify shows without a login (public). Podcast episodes are left out.

A track is marked **In library** with its folder when the active library has an MP3, or its incoming folder any audio file, whose tags have the same title and at least one of the same artists. "Original Mix", "Extended Mix", "Radio Edit" and "(feat. …)" in a title make no difference; another remix is another track. An "Extended Remix" counts as the "Remix" of the same name. An MP3 lying directly in the library's folder is shown as **In library: no genre folder**, unless there is a copy in a genre or the incoming folder. Vinyl snippets don't count. Files without artist and title tags aren't recognised, and the other library isn't searched.

Limits:

- Spotify's public page gives at most 100 tracks of a playlist. The screen says when yours may be longer; put the rest in a second playlist.
- The app reads Spotify's public page for embedding a playlist, which is not an official interface. If Spotify changes it, loading fails until Cratekeeper is updated.

The list and its results stay while you use other screens. Only the last loaded link is remembered; after a restart or a switch of library it is filled in, ready to load.

### Shops

After loading, the app looks up every track that is not in the library on Bandcamp, one after the other (**Checking Bandcamp… 12 of 40**). Every track, marked ones too, has these buttons; they open a page in your browser:

- **Buy on Bandcamp** opens the track's page when Bandcamp has that title by one of its artists. Otherwise the button is **Search Bandcamp**: nothing matching was found (bootlegs and other versions don't count), the page is on an artist's own domain, or the track wasn't looked up.
- **Search Beatport** searches Beatport for the artists and title. It is only a search link, and the app can't tell whether Beatport has the track: Beatport blocks automated requests and gives its API only to partners.
- **Search Google** searches Google for the track to buy on Beatport, Bandcamp, Traxsource or Juno Download. The app doesn't read the results.

If Bandcamp refuses or can't be reached, the lookups stop with **Bandcamp check stopped** and the reason; **Continue** takes them up again. The lookup uses Bandcamp's own search box, which is not an official interface either.

### Add files

**Add files…** copies the audio files you pick (MP3, M4A, WAV, AIFF, FLAC, OGG), such as your purchases in Downloads, into the active library's incoming folder. They then show up on Sort, without moving the selection or stopping what plays there. The originals stay where they are and are not changed. Unpack ZIP files first; the app doesn't.

A file of the same name in the incoming folder is kept and the copy gets a number (`x (1).mp3`). A file that is already inside the active library is not copied. If a file can't be copied, the others still are, and the app says which failed and why.

## Phone access

Sort the incoming tracks from your phone's browser while the library stays on the Mac: listen, rate, move into a genre, trash and undo. It works in your home network, or over your VPN from outside.

Phone access is on until you turn it off under **Settings → Phone** (`⌘,`) with **Turn off**, and the app remembers that. Cratekeeper then listens on port 4710. It only works while the app is open and the Mac is awake; it doesn't keep the Mac awake. macOS may ask at the first start whether Cratekeeper may accept incoming connections.

### Set up the phone

1. The **Phone** card in Settings shows the address of your Mac, such as `http://192.168.1.20:4710`. Give the Mac a fixed IP address in your router (in UniFi), so the address stays the same.
2. From outside your home network, connect the phone to your VPN first. Cratekeeper doesn't set up the VPN.
3. Open the address in the phone's browser and add the page to the home screen.
4. Open it from the home screen. On the Mac click **Pair a phone**, type the six digits on the phone and tap **Pair**.

To get a code in the shell instead, while phone access is on:

```bash
nc -U ~/Library/Application\ Support/timosur.genre-sorter/phone.sock
```

It prints a new code, which also shows in Settings and replaces the one before. Only your own macOS user can ask for it.

### Sort on the phone

Switch between **Electronic** and **Commercial** at the top. The page shows one incoming track at a time, with **Previous** and **Next**, and plays it.

- **Stars** rate an MP3; tap the current star count again to clear it. Other formats have no rating.
- **A genre** moves the track into it and shows the next one. As on the Mac, an MP3 needs a rating first, and Electronic needs a four-digit **Year**, taken from the tag or typed. If the folder already has a file of that name, nothing is moved until you choose **Keep both**, which adds a number (`x (1).mp3`).
- **Trash** moves the file to `_BACKUP_ORGANIZE/_TRASH`; nothing is deleted.
- **Undo** takes back the moves, trashing and ratings made from a phone in the shown library, one by one, while the app is running. It never takes back what you did on the Mac, and `⌘Z` on the Mac never takes back what a phone did. After you choose another library folder on the Mac, the steps made in the old one are dropped once you change something from a phone.

If the audio stops loading, the page loads it once more by itself and then offers **Reload audio**. If a format can't be played on the phone, the page says so and you can still sort the track. When the connection drops, the page doesn't send the action again: tap **Try again** and the list shows what happened.

The Mac's lists follow what you do on the phone. What plays on **Sort** keeps playing unless you sort that very track.

Creating genres, moving to the other library, looking up a year and replacing a file are only possible on the Mac.

### Who gets in

- A phone gets in only with the code that **Pair a phone** shows. A code works once, for 5 minutes, and stops working after 5 wrong entries. Without pairing, the app only hands out the empty page. **Unpair all** removes every paired phone at once.
- Requests from public internet addresses are refused, also from a paired phone.
- The connection is plain HTTP. The VPN encrypts the way from outside, but inside your home network someone who reads the traffic could take over the phone's access, and sort or trash incoming tracks; **Unpair all** ends that.
- If another program uses port 4710, phone access stays off and the card says so.

## Write to Rekordbox DB

Writes the active library straight into rekordbox's own library database (`master.db`), which [rbxport](https://github.com/chrisle/rbxport) also uses:

- Adds every sorted track to the collection.
- **Electronic**: creates a folder per genre with one playlist per year, ordered oldest to newest, and adds each track to its year playlist.
- **Commercial**: creates one folder `Commercial` with one playlist per genre, so its `House` stays apart from Electronic's. A `Commercial` folder you already have is reused.
- Keeps a `★ Alltime Favs` playlist with the 5-star tracks at the top of each Electronic genre folder, and one for all of Commercial at the top of `Commercial`. A track's stars are copied from the file when it is first added; after that the rating in rekordbox/rbxport counts, so rate or un-favourite sorted tracks there and export again.
- Sets each year or genre playlist to exactly the tracks in its folder. In `Commercial`, that includes a playlist of yours that is named like a genre.
- Deletes year playlists whose `Genre/Year` folder is gone or empty, and `Commercial` playlists whose genre folder is empty. If you delete a Commercial genre folder in Finder, delete its playlist in rekordbox yourself. Other playlists you made and smart playlists are left alone.
- Leaves the other library's folders, playlists and tracks alone.
- Running it again only adds what is new.

Before you click it:

- **Quit rekordbox.** The write is refused while rekordbox is running.
- If rbxport is open, reload its library afterwards.
- Electronic can't be exported, to the database or as XML, while it has a genre folder named `Commercial`; rename that folder.
- `master.db` is backed up to `<library root>/_BACKUP_ORGANIZE/rekordbox-db` before the first write (the last 5 are kept).
- Tracks are added without analysis (beatgrid, key, waveform). Analyze them in rekordbox or rbxport before exporting to USB.
- A track moved on disk, or in a renamed genre folder, keeps its cues and rating in rekordbox as long as its file name stays the same and it is clear which file it is. Otherwise it is added as a new track. A renamed genre's old folder or playlist stays in rekordbox; delete it there.
- If a folder in the library can't be read, or rekordbox already uses a name the export needs for something else, such as a smart playlist `Commercial/Pop`, the export stops and says so before it writes anything.

## Back up to a NAS

1. Connect the file share in Finder: **Go → Connect to Server** (`⌘K`), e.g. `smb://nas.local/music`.
2. Under **Settings** (`⌘,`), choose a **Backup folder** on the share; the app remembers it.
3. Click **Back up** at the top. Only new and changed files are copied, so later backups are quick. If the connection drops, run it again to continue.

Back up copies the active library, so run it once in each. Electronic's backup is a folder `Cratekeeper Backup` in the one you picked, Commercial's is `Cratekeeper Backup Commercial` next to it. You can switch libraries while a backup runs. Each has:

- `Library/` is a copy of the library root as of the last backup, without `_BACKUP_ORGANIZE/_TRASH` and apps. To restore, copy its contents back.
- `Removed/<date>/` keeps files that were deleted, moved or changed since the backup before. It is never cleaned up; delete old dates yourself when space runs low.

rekordbox's own `master.db` lives outside the library root and is not part of it, only the copies in `_BACKUP_ORGANIZE/rekordbox-db` are.

## Add vinyl

Turns a vinyl record into one MP3 snippet per track, so vinyls are sorted like your digital tracks and show up in rekordbox and on the CDJ next to them.

Vinyls belong to the library that is active when you add them, and the Vinyls and Print stickers screens list that library's records. Both libraries share one sequence of record IDs, so a number on a sleeve is never used twice. If the other library's folder is missing (disk not connected), no new record can be added until it is back.

Before the first use:

- Install the tool snippets need: `brew install ffmpeg`.
- Create a personal access token under Discogs → Settings → Developers and paste it into the screen. It is kept in the macOS Keychain.
- Recording asks for microphone access the first time. If it was denied, allow Cratekeeper under **System Settings → Privacy & Security → Microphone**.

How it works:

1. Search Discogs by artist, title, catalog number or barcode, or paste a Discogs release URL, and pick the release. If its label and catalog number are already in either library, the screen asks before adding another copy.
2. The release becomes a **draft** with the next free record ID (`000001`, `000002`, …) and the Discogs tracklist, which you can edit. Tracks that already carry a rating show it as stars, with or without a snippet; **✕** removes a track you don't want.
3. For each track, **Record** it from an audio input. A live waveform shows the input while recording, and the whole recording is saved when you stop. A saved snippet's waveform appears under the track, where you can play it. To cut it down later, click **Cut**, drag over the part on the waveform and click **Save snippet**; the rest is dropped.
4. When every track has a snippet, **Finish** writes `[VINYL 000123-A1] Artist - Title.mp3` per track into the incoming folder and removes the draft. The title tag is `[VINYL 000123-A1] Title`, so the record ID shows on the CDJ. Genre and rating are left for you to set while sorting.

Finished vinyls are just these MP3 files; there is no separate database. The **Vinyls** screen (`⌘5`) reads them from the library, groups them by record ID and shows where each track is sorted. **Delete record** moves all of a record's tracks to `_BACKUP_ORGANIZE/_TRASH`, like Delete in Sort. Trashed tracks no longer count as "already added", but their record ID is never handed out again, since it may already be on a sticker.

Drafts survive restarts. Each draft is a folder `<library root>/_VINYL/drafts/<id>/` with a `draft.json` and the cut snippets:

```json
{
  "id": "000123",
  "discogs_id": 123, "discogs_url": "https://www.discogs.com/release/123",
  "artist": "Definition", "title": "Lux EP", "label": "Definition:Music", "catno": "DEF016", "year": "2019",
  "format": "Vinyl, 12\", EP", "styles": "Deep House", "notes": "", "cover_url": "https://…",
  "tracks": [{ "position": "A1", "artist": "Definition", "title": "Raven", "snippet": "snippet-1735000000000.mp3" }]
}
```

Every field is optional. A track's `snippet` is a file in the same folder whose name starts with `snippet-`, or `null` when it still needs one. `notes`, `discogs_url`, `format` and `styles` end up in the MP3's comment.

## Print stickers

Prints a sleeve sticker per vinyl record: the record ID, label and release, then one line per track with position, stars, key, BPM, genre, artist and title. Empty fields are left out. Open it with **Print stickers** on the Vinyls screen (`⌘5`).

The sheets are A4 with 12 stickers, 2 × 6 without gaps, 97 × 42.3 mm each.

1. Click **Test page** and print it on plain paper, on **A4 at 100% scale** (not "fit to page"). Hold it against a sticker sheet; if the outlines are off, adjust `--sheet-left` and `--sheet-top` in `src/screens/vinyl/PrintStickers.module.css`.
2. Pick records, or click **Select not printed**.
3. On a partly used sheet, set **First free sticker on the sheet** (1–12, counted left to right, top to bottom).
4. Click **Print**, again on A4 at 100%. Afterwards answer "Did it print?"; **Yes** marks the records as printed.

Text shrinks from 9 to 6 pt to fit. A record that is still too long continues on the next sticker, marked `(1/2)`, `(2/2)`.

The genre is the folder the track is sorted into, so after re-sorting or re-rating just print again. Key and BPM come from the file's tags or, when those are empty, from rekordbox's analysis of the file (read only, rekordbox may be running). Keys are printed in Camelot notation.

Printed record IDs are kept in `<library root>/_VINYL/printed.json`.

## Hotkeys

- `Space`: play/pause selected track, or the vinyl track or snippet you are playing
- `←` / `→`: seek back/forward 10 seconds
- `N` / `P`: next/previous track
- `Enter`: move selected track into the first quick slot genre
- `1`–`9`: move selected track into that quick slot genre
- `Delete` / `Backspace`: move selected track to `_BACKUP_ORGANIZE/_TRASH`
- `1`–`5` on the Unrated screen: rate the track
- `Cmd/Ctrl+Z`: undo last move (also to the other library), delete, or rating on Library or Unrated
- `Cmd+1` … `Cmd+7`: Library, Sort, Duplicates, Unrated, Vinyls, Add vinyl, Get music
- `Cmd+,`: Settings

Hotkeys are ignored while typing in a text field.

## Development

Needs Node.js and a recent stable Rust toolchain.

```bash
npm install
npm run tauri:dev
```

In `tauri:dev` the phone's page comes from `dist/`, not from the dev server: run `npm run build` first, and again after changing it.

Tests (`RBXPORT_TEST=1` stops them from writing to your real rekordbox library):

```bash
npm test
cd src-tauri && RBXPORT_TEST=1 cargo test
```

Everything CI checks on pull requests (types, lint, formatting, tests); any warning fails:

```bash
npm run check
```

`npm install` sets up a Git hook that runs the same before a push to `main`.

Larger changes are planned with [OpenSpec](https://github.com/Fission-AI/OpenSpec) and built with Claude Code: `/opsx:propose`, then `/implement-change`, which ends with a pull request. See [`AGENTS.md`](AGENTS.md).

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
