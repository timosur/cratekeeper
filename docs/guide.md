# Cratekeeper guide

How to use each part of the app. For what it is and how to install it, see the [README](../README.md); for its exact behavior, the [specs](../openspec/specs).

- [Library layout](#library-layout)
- [Sort](#sort)
- [Library](#library)
- [Clean up](#clean-up)
- [Get music](#get-music)
- [DJ sets](#dj-sets)
- [Add vinyl](#add-vinyl)
- [Print stickers](#print-stickers)
- [Write to Rekordbox DB](#write-to-rekordbox-db)
- [Back up to a NAS](#back-up-to-a-nas)
- [Sync to SD card](#sync-to-sd-card)
- [Phone access](#phone-access)
- [Hotkeys](#hotkeys)

## Library layout

There are two libraries. Switch at the top; every screen, export and backup works on the active one.

```text
~/Music/Library/Electronic/    ~/Music/Library/Commercial/
├── 00 New/                    ├── 00 New/      # incoming tracks (or 00_NEW_IN)
├── 01 Sets/                   ├── Pop/
├── House/                     └── Schlager/
│   ├── 2019/
│   └── 2024/
└── Techno/
    └── 2023/
```

- **Electronic** sorts into `Genre/Year`, **Commercial** into `Genre` only.
- Choose other folders under **Settings** (`⌘,`). The two must not lie inside each other.
- Folders starting with `_` or `.` are never genres. `01 Sets` is reserved for [recorded sets](#dj-sets).
- A deleted track, set, record or draft goes to `_BACKUP_ORGANIZE/_TRASH` in the library folder.
- `⌘Z` undoes moves, deletions of tracks and sets, and ratings of sorted tracks and sets, for as long as the app is running.

## Sort

`⌘2` lists the incoming tracks. Listen, click the stars, and press `1`–`9` to move the track into the genre on that pad. `Enter` uses pad 1. The Mac's play/pause key controls the preview while it plays.

With more than nine genres, the pads show them by name in pages of nine: press `G` for the next page, or use the arrows above the pads. `1`–`9` and `Enter` act on the page shown, and it stays after a move. The phone lists every genre.

- **Rating**: an MP3 needs one before it can be moved. It is saved in the file. Other formats can't store one and move without.
- **Year** (Electronic): comes from the file's tag. Type another, click **Current year**, or click **Find** to look it up on MusicBrainz.
- **Name already taken**: choose **Keep both** (adds a number), **Overwrite** or **Cancel**.
- **To Commercial** / **To Electronic** moves the track to the other library's incoming folder.

## Library

`⌘1` lists every sorted MP3: **By genre**, **Recently added** or **Playlists**. Rate tracks, delete them, or send them **Back to sorting** if the genre is wrong.

Ratings of tracks already in rekordbox don't change there.

### Playing

Play starts a queue with that track and the ones after it in the list; **Shuffle all** plays everything the filters show. The bar at the bottom keeps playing when you change screens.

**Auto mix** (Mac only) blends each track into the next:

- On the beat, if rekordbox has analyzed both tracks and their tempos are within 6 %. The next track is brought to the playing tempo, and its pitch moves along.
- As an 8-second crossfade otherwise, also for tracks moved since the last export.
- With rekordbox's phrase analysis, the blend starts where the outro begins and lasts up to 64 beats; the rest of the outro isn't played. Without it, the blend comes at the very end. Switch **Phrase** on in rekordbox's analysis settings.
- Sets, and tracks under a minute or over 15 minutes, are not blended.

The bar shows the coming blend: green on the beat, amber for a crossfade. Blending holds two tracks in memory, usually about 320 MB.

### Playlists

**Add to playlist** on a track adds it. Playlists are kept per library in `playlists.json`, separate from rekordbox's. A track you move to another folder has to be added again.

## Clean up

- **Duplicates** (`⌘3`): tracks with the same file name in several folders, or the same artist, title and about the same length. Click **Keep** on the right copy; the others go to the trash. Cues in rekordbox belong to one copy: if you keep one with another file name, they are lost at the next export.
- **Unrated** (`⌘4`): sorted MP3s without stars, one at a time. Press `1`–`5` to rate and go on.

If you send a track that is already in rekordbox **Back to sorting**, sort it again before the next export. Otherwise the export removes it from rekordbox, cues included.

## Get music

`⌘7`: paste the link of a public Spotify playlist and click **Load**. Each track shows **In library** with its folder, or where to buy it:

- **Bandcamp**: a direct link and price if the track is found, else a search.
- **Discogs**: the vinyl release, its lowest price worldwide and how many are for sale. **Vinyl in Germany** opens the offers that ship from there. Needs the Discogs token from [Add vinyl](#add-vinyl).
- **Beatport** and **Google**: searches only.

Good to know:

- Spotify shows at most 100 tracks of a playlist; put the rest in a second one.
- Tracks are matched by their artist and title tags, in the active library only. Another remix counts as another track.
- Discogs limits requests, so 100 missing tracks can take 10 minutes.
- Spotify and Bandcamp have no official interface for this. If they change their pages, it stops working until the app is updated.

**Add files…** copies audio files, such as your purchases, into the incoming folder. Unpack ZIP files first.

## DJ sets

`⌘8` lists your recorded sets, kept in `01 Sets` in Electronic. They are not treated as tracks and not exported to rekordbox.

1. **Add sets…** copies MP3s, for example from a recorder's card. They appear under **To file**.
2. Check the suggested date and name, add event, style and who played if you like, and click **Save**. The file moves to `01 Sets/<year>/<date> <name>.mp3`, with the details in its tags.
3. Under **Edit**, paste a track list, one `Artist - Title` per line, optionally starting with its time (`12:30`).

In the track list, click a line with a time to play from there. **Save as playlist** makes a playlist of the tracks you have in the library. A set continues where you stopped; **Previous** starts it over.

Other formats can be played but not filed or rated; convert them to MP3 first.

## Add vinyl

Turns a record into one MP3 snippet per track, so vinyl is sorted like your files and shows up on the CDJ.

Before the first use:

- `brew install ffmpeg`
- Create a token on Discogs under Settings → Developers and paste it into the screen. It is kept in the macOS Keychain.

For each record (`⌘6`):

1. Search Discogs, or paste a release URL, and pick the release. It becomes a draft with the next free record number, such as `000123`.
2. **Record** each track from an audio input. Use **Cut** to keep only a part.
3. Click **Finish**. The snippets go to the incoming folder as `[000123-A1] Artist - Title.mp3`, where you rate and sort them.

**Vinyls** (`⌘5`) lists your records and where their tracks are. A number is never used twice, in either library.

Drafts are kept in `_VINYL/drafts/<number>/` in the library folder: a `draft.json` and the `snippet-…` files its tracks name. Another program may add a snippet: it sets the track's `snippet` and raises `revision` by one. The list is read again when you return to the window; close and reopen a draft that was open.

## Print stickers

**Print stickers** on the Vinyls screen prints a sleeve sticker per record: number, label, release, and per track its position, stars, key, BPM and genre. The sheets are A4 with 12 stickers of 97 × 42.3 mm.

1. Print a **Test page** on plain paper at **100 % scale** and hold it against a sheet. If it is off, adjust `--sheet-left` and `--sheet-top` in `src/screens/vinyl/PrintStickers.module.css` and build the app.
2. Pick records or click **Select not printed**. On a partly used sheet, set the first free sticker.
3. **Print** at 100 %, then confirm that it printed.

## Write to Rekordbox DB

Writes the active library into rekordbox's own database. **Quit rekordbox first.**

- **Electronic** becomes a folder per genre with a playlist per year, **Commercial** one folder with a playlist per genre.
- `★ Alltime Favs` playlists collect the 5-star tracks.
- These playlists are set to exactly what is in the folders, and removed when a folder is empty. If you delete or rename a genre folder yourself, delete its old playlist or folder in rekordbox too. Your other playlists are left alone, except one inside `Commercial` that is named like a genre.
- Stars are copied when a track is first added. After that the rating in rekordbox counts.
- A moved track keeps its cues as long as its file name stays the same.
- New tracks aren't analyzed yet; do that in rekordbox.
- Electronic can't be exported while it has a genre named `Commercial`.

The database is backed up to `_BACKUP_ORGANIZE/rekordbox-db` at the start of each export; the last 5 are kept.

**Export XML** writes `rekordbox.xml` into the library folder instead, for rekordbox's XML import.

## Back up to a NAS

1. Connect the share in Finder (`⌘K`).
2. Choose a **Backup folder** on it under **Settings**.
3. Click **Back up** at the top, once per library. Only new and changed files are copied. If the connection drops, run it again.

The backup is in `Cratekeeper Backup` (Commercial: `Cratekeeper Backup Commercial`):

- `Library/` is a copy of your library without the trash. To restore, copy it back.
- `Removed/<date>/` keeps files that were deleted, moved or changed since. It is never cleaned up; delete old dates yourself.

rekordbox's live database is not included, only the copies made at each export.

## Sync to SD card

For an offline MP3 player. **Sync to SD card…** on Library:

1. Pick a folder on the card.
2. Tick genres, years, playlists and sets.
3. **Check** shows what would be copied and removed, **Sync** does it.

It writes only to `Cratekeeper/<library>/` in that folder and removes files there that you no longer tick. Playlists are saved as `.m3u`.

## Phone access

Use the app from your phone's browser, at home or over a VPN, while the files stay on the Mac. It works while Cratekeeper is open and the Mac is awake.

1. **Settings → Phone** shows an address like `http://192.168.1.20:4710`. Give the Mac a fixed IP address in your router so it stays the same.
2. Open it on the phone and add it to the home screen.
3. Click **Pair a phone** on the Mac and type the code on the phone.

To get a code in the shell instead:

```bash
nc -U ~/Library/Application\ Support/timosur.genre-sorter/phone.sock
```

The phone has Sort, Library, Unrated, Duplicates, Add vinyl, Get music and Sets. **Record** uses an audio input of the Mac and stops after 60 minutes. **Add files…** sends files of up to 1 GB; keep the page open until it is done.

Only the Mac can export, back up, sync a card, print stickers, file sets, change settings and overwrite files. **Undo** on the phone takes back only what a phone did, and `⌘Z` only what the Mac did.

### Who gets in

- Only paired phones, and only from private network addresses. **Unpair all** removes them at once; **Turn off** stops phone access.
- A paired phone can play, rate, move and trash tracks, and record from any audio input of the Mac, its microphone included. It can't delete a track for good.
- The connection is not encrypted. Someone who reads the traffic in your home network could take over the phone's access.

## Hotkeys

| Key | Does |
|---|---|
| `⌘1` … `⌘8` | Library, Sort, Duplicates, Unrated, Vinyls, Add vinyl, Get music, Sets |
| `⌘,` | Settings |
| `Space` | Play or pause |
| `⌘→` / `⌘←` | Next or previous track in the bar, on Library and Sets |
| `⌘Z` | Undo |
| **On Sort** | |
| `1`–`9` | Move into the genre on that pad |
| `Enter` | Move into the genre on pad 1 |
| `G` | Next page of genres |
| `N` / `P` | Next or previous track |
| `←` / `→` | Back or forward 10 seconds |
| `Delete` | Move to the trash |
| **On Unrated** | |
| `1`–`5` | Rate |
