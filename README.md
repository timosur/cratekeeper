# Cratekeeper

Keyboard-first macOS app for DJs who play both digital and vinyl. It sorts new music into genre folders, keeps your records in the same library and writes everything to rekordbox. Your files stay ordinary files in ordinary folders, and nothing is deleted for good: removed tracks go to a trash folder.

![A tour of Cratekeeper: Library, playlists, sorting a track with one key, duplicates, missing ratings, adding a vinyl, the vinyl collection, stickers, Get music, DJ sets, settings and the export to rekordbox](docs/tour.gif)

| | |
|---|---|
| **[Sort](#features)** | Listen to new tracks, rate them and file each into `Genre/Year` with one key. A second library, **Commercial**, does the same for wedding and party music with plain `Genre` folders. |
| **[Library](#features)** | Browse, filter, rate and play what you have sorted, make playlists, and let **Auto mix** blend one track into the next. |
| **[Clean up](#features)** | Find duplicates and tracks without a rating. |
| **[Vinyl](#add-vinyl)** | Look up a record on Discogs and record a snippet of each track, tagged with the record's number (`[VINYL 000123-A1]`), so you find it on the shelf straight from the CDJ. [Print stickers](#print-stickers) for the sleeves. |
| **[Get music](#get-music)** | See which tracks of a Spotify playlist you lack and where to buy them, as files or on vinyl. |
| **[DJ sets](#dj-sets)** | File your recorded sets by date, with track lists you can click. |
| **[Phone](#phone-access)** | Do most of this from your phone's browser while the files stay on the Mac. |
| **[rekordbox](#write-to-rekordbox-db)** | Write a folder per genre with a playlist per year straight into rekordbox's library, or export XML. |
| **[Copies](#back-up-to-a-nas)** | Back up to a NAS, and keep an [SD card](#sync-to-sd-card) for an offline player up to date. |

There is also a list of all [hotkeys](#hotkeys). Cratekeeper was called Genre Sorter up to v0.5.0.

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
├── 01 Sets/               ├── Pop/
├── House/                 │   └── Falco - Der Kommissar.mp3
│   ├── 2019/              └── Schlager/
│   └── 2024/
└── Techno/
    └── 2023/
```

- **Electronic** sorts into `Genre/Year` and defaults to `~/Music/Library/Electronic`. If that has no incoming folder, the app looks in the folders above where it was started.
- **Commercial** sorts into `Genre`, without years, and defaults to `~/Music/Library/Commercial`. Files in subfolders of a genre count as that genre; linked folders (symlinks) are skipped.

To use another folder, switch to the library and choose it under **Settings** (`⌘,`); the app remembers one per library. The two folders must not be the same or lie inside each other. If a library has no incoming folder, the app offers to create `00 New` and writes nothing until you confirm.

Folders starting with `_` or `.` are never treated as genres, so a new genre can't be named like that. It can't contain `/` or be the name of the incoming folder either.

`01 Sets` is reserved for recordings of DJ sets, in any spelling of its case: it is not a genre in either library, and a new genre can't be named like that. Its files are not listed on Sort, Library, Unrated or Duplicates, don't count as "In library" on Get music and are not exported to rekordbox. The NAS backup includes them.

## Features

- **Library** (`⌘1`, the start screen) lists every sorted MP3 in the library in three views, switched at the top. **By genre** has one card per genre with 10 tracks per page; filter by genre, year (Electronic only) or text at the top, or by text within one genre. **Recently added** lists the 100 newest files, newest first, with the genre in each row; the text at the top filters them. **Playlists** lists your playlists (see below). Each row shows the cover from the MP3 (a plain square if there is none or it can't be read), and has a play button, **Add to playlist**, **Back to sorting** and **Delete** (moves the track to `_BACKUP_ORGANIZE/_TRASH`); click the stars to rate the track (the current star count clears it); `⌘Z` brings back the previous stars. Tracks already in rekordbox keep the rating they have there. If a track sits in the wrong genre, **Back to sorting** moves it to the incoming folder, as on Unrated (see below). Rows on Library have no waveform of their own: it is in the bar below.
- **Playing from Library**: the play button starts a queue made of that track and the tracks after it in the list shown at that moment (a genre card with its filter, Recently added, or a playlist); the queue keeps its tracks if you change the filter later. **Shuffle all**, next to the genre and year pickers in By genre, plays every track the filters show in random order. Space plays or pauses and `⌘→` / `⌘←` go to the next and previous track while Library or [Sets](#dj-sets) is shown (a set is a queue of its own, so there `⌘←` starts it over); the bar's buttons work on every screen.
- **Queue player**: the bar under every screen while a queue exists and it isn't hidden: cover (read from the MP3, a placeholder if there is none), title, artist, its waveform (click it to play from there), **Previous** (starts the track again after 3 seconds, else goes back), **Play**/**Pause**, **Next** and **Shuffle** (remembered across restarts), on the Mac also **Auto mix**. It keeps playing when you change screens and stops when you switch library; playing a track on another screen, such as Sort, Unrated or Duplicates, pauses it and hides the bar. **✕** hides the bar without stopping the music. The bar is back when you open Library or play the queue again. A queued track that is gone or can't be played is skipped with a message in the status bar, and after three skips in a row it stops; if the phone loses the Mac it reloads like Sort does. Title, artist and cover go to the lock screen or Now Playing with next, previous and play/pause; whether the lock screen controls and the Mac's media keys work depends on the browser and the Mac.
- **Auto mix** (Mac only; a button next to **Shuffle**, off at first and remembered across restarts) blends each track of the queue into the next; the order stays as it is. If rekordbox has analysed both tracks and the next one is within 6 % of the tempo that is playing, it is brought to that tempo and the two blend on the beat, bar on bar, over 16, 32 or 64 beats: as long as the shorter of the playing track's outro and the next one's intro. That needs rekordbox's phrase analysis (the coloured strip above its waveform; switch Phrase on in its analysis settings and analyse the tracks again). Without it the blend is 32 beats where that is at most 8 % of the shorter track, else 16. Where that doesn't fit it is shorter, down to 8 beats. The pitch moves with the tempo, as on a turntable, and the track keeps that tempo until it ends; starting a track yourself plays it at its own. Otherwise the last 8 seconds crossfade into the next track. When rekordbox's library can't be read, tracks are only crossfaded and the status bar says so once per queue. Tracks under a minute or over 15 minutes and [sets](#dj-sets) are not blended, nor is one that isn't loaded in time or can't be decoded for blending; it then plays as without auto mix. A track you moved in the app is only crossfaded until the next export, because rekordbox still has the old path. While **Auto mix** is on, the coming blend is marked on the bar's waveform, green on the beat and amber for a crossfade, and a line below says which track is next, how it blends and in how long, or why it doesn't. The beat grids and phrases are only read, also while rekordbox runs; nothing is written to rekordbox or to your files. Two tracks of a blend are held decoded in memory, about 320 MB for two 7-minute tracks and up to about 700 MB for two of 15 minutes.
- **Playlists** are kept per library in `playlists.json` in the library folder; nothing is written until you change a playlist. **New playlist** makes one (1 to 100 characters, no `/` or `\`, not the same as another one when case is ignored), **Rename** and **Delete** (after a question; the tracks stay in the library) change it, **Add to playlist** in a row appends a track ("Added to Car.", or "Already in Car." if it is there), and each entry can be moved **Up**, **Down** or removed. Playing an entry starts a queue of the playlist. An entry whose file is no longer at its path stays listed greyed as "Not in the library any more" and is skipped when played; it shows normally again when the file is back, for example after `⌘Z` on a delete. Entries are not moved along when you move a file to another folder. If a phone changed the playlists since the Mac read them, your change is refused with "Playlists were changed on another device. They have been read again; try once more." and the list shows what is there now. The phone has the same views and playlists.
- Waveform preview with play/pause; clicking the waveform plays from there, as it does on every screen
- Queue from the incoming folder, with filtering and sorting
- Read-only track info panel with the core fields and every tag found in the file
- Genre target via quick slots `1`–`9`, the first nine genres in alphabetical order
- Move into `Genre/Year`, or `Genre` in Commercial, which needs no year. In Electronic the year comes from the track's year tag; you can override it by typing a year, clicking **Current year**, or clicking **Find** and picking a MusicBrainz result (it searches by the title and artist tags, retrying if MusicBrainz is busy, and opens a Google search when tags are missing or nothing is found). **Reset** goes back to the tag year.
- Star rating (1–5) saved into the file's tags (MP3 only). An MP3 needs a rating before it can be moved; other formats can't store one and move without. Click the current star count again to clear it.
- **Unrated** (`⌘4`) lists sorted MP3s that have no star rating, one at a time: listen, click the stars or press `1`–`5`, and the next one follows. Tracks already in rekordbox keep the rating they have there. If the genre doesn't fit, **Back to sorting** moves the track to the incoming folder, where you rate and sort it again on Sort; `⌘Z` puts it back in its genre folder. A file of the same name there is kept and the moved one gets a number (`x (1).mp3`). If the track is already in rekordbox, sort it again before the next export: an export while it waits in the incoming folder removes it from rekordbox, cues included, and a numbered file is added as a new track.
- If the genre folder already has a file of the same name, a dialog asks: **Keep both** adds a number (`x (1).mp3`), **Overwrite** replaces that file, **Cancel** (or `Esc`) moves nothing. A file is only replaced if you chose to overwrite it: if one of that name appears in the target folder after the app checked, nothing is moved and the app says "A file with this name has just appeared in the target folder. Try again."
- Moves, trash, ratings, undo and rekordbox exports run one after the other. The window stays usable while one waits, for example for a copy to another disk; the two export buttons are disabled while an export runs
- **To Commercial** in Electronic, **To Electronic** in Commercial (under Actions on Sort) moves the selected incoming track into the other library's incoming folder, also on another disk. It needs no rating or year, and the file's tags and stars stay as they are. A file of the same name there is kept and the moved one gets a number (`x (1).mp3`). Moving one track of a vinyl record splits the record over both libraries; each library's **Vinyls** screen then shows its part. While a move to another disk runs, that track can't be sorted, rated or deleted on Sort or Library, and no second move to the other library starts.
- **Duplicates** (`⌘3`) lists sorted tracks that are in the library more than once: files with the same name (case ignored) in more than one `Genre/Year` folder, in Commercial in more than one genre, and files with the same artist and title tags (case and surrounding spaces ignored) that are each at most 2 seconds longer than the shortest of them, in any format and also within one folder. Files without an artist, title or readable length are matched by name only. The two libraries are not compared with each other. Before it trashes a copy, the app checks again; if the copies have changed since they were listed, nothing is trashed and the list is updated. If a copy can't be moved, it stops there and `⌘Z` brings back the ones already trashed; the copy you keep is never trashed. It resolves one duplicate at a time: until it is done, further **Keep** clicks are ignored, and deleting on Library and `⌘Z` are refused. Each copy shows its file name. Cues in rekordbox belong to one copy: if you keep a copy with another file name, they are lost at the next export.
- Undo the last move, or a rating made on Library, Sets or Unrated; each library has its own undo history while the app is running. If the moved file is no longer there, the app says so and drops that step, so you can still undo the ones before it. A move to the other library is undone from the library the track came from
- Light and dark mode: **Auto** follows macOS, or switch to **Light** / **Dark** in the header
- **Sets** (`⌘8`) lists your recorded DJ sets and files them by date, see [DJ sets](#dj-sets)
- **Vinyls** (`⌘5`) lists every vinyl record in the library; **Add vinyl** (`⌘6`): see [Add vinyl](#add-vinyl). **Print stickers** on the Vinyls screen: see [Print stickers](#print-stickers).
- **Get music** (`⌘7`) shows which tracks of a Spotify playlist the library still lacks and where to buy them, see [Get music](#get-music)
- Counters on the screen icons show what is left to do: tracks to sort, duplicates, unrated tracks, vinyl drafts and, on the Mac, sets to file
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

After loading, the app looks up every track that is not in the library on Bandcamp, one after the other (**Checking Bandcamp… 12 of 40**), and on Discogs for [vinyls](#vinyls-on-discogs). Every track, marked ones too, has these buttons; they open a page in your browser:

- **Buy on Bandcamp** opens the track's page when Bandcamp has that title by one of its artists. Otherwise the button is **Search Bandcamp**: nothing matching was found (bootlegs and other versions don't count), the page is on an artist's own domain, or the track wasn't looked up.
- **Search Beatport** searches Beatport for the artists and title. It is only a search link, and the app can't tell whether Beatport has the track: Beatport blocks automated requests and gives its API only to partners.
- **Search Google** searches Google for the track to buy on Beatport, Bandcamp, Traxsource or Juno Download. The app doesn't read the results.
- **Vinyl in Germany** or **Search Discogs**, see [Vinyls on Discogs](#vinyls-on-discogs).

Under a track with **Buy on Bandcamp**, the app shows what its page asks, in the page's own currency: **MP3: £1.00 on Bandcamp**, or **MP3: free or name your price on Bandcamp** when there is no minimum. No price is shown when the page has none for the track alone (it may be sold only with the album) or can't be read; the button still opens the page.

If Bandcamp refuses or can't be reached, the lookups stop with **Bandcamp check stopped** and the reason; **Continue** takes them up again. The lookup uses Bandcamp's own search box, which is not an official interface either.

### Vinyls on Discogs

The app also looks up every track that is not in the library on Discogs (**Checking Discogs… 12 of 40**), beside the Bandcamp lookups. A vinyl release counts when its tracklist has that title by one of its artists, by the same rule as for the library. The first three releases Discogs finds are checked, one with copies for sale first, so another pressing that is for sale can be missed.

- **Vinyl: Lux EP · from €8.50 worldwide, 12 for sale**: the release, its lowest price in euros and how many copies are for sale. The price is the lowest one **worldwide**: the copy may be in another country, there may be none in Germany, and shipping isn't included. Discogs gives the app no prices by country.
- **Vinyl: Lux EP · none for sale**: no checked release with the track has a copy for sale.
- **Vinyl in Germany** opens that release's offers on Discogs in your browser, filtered to copies that ship from Germany.
- Without a match the button is **Search Discogs**: Discogs' marketplace search for the artists and title, filtered to vinyl that ships from Germany.

The lookups need the Discogs token you enter under [Add vinyl](#add-vinyl); without one the screen says so, and they start once you have saved it. Discogs limits how often it can be asked, so the check takes up to about 10 minutes for 100 missing tracks, usually less. If Discogs refuses or can't be reached, the vinyl lookups stop with **Discogs check stopped** and the reason; **Continue** takes them up again at the same track. If the reason is **Discogs rejected the token**, search for a record under [Add vinyl](#add-vinyl): the token field appears there once that search is rejected too. Save a new token and go back to **Get music**, where the check goes on by itself.

### Add files

**Add files…** copies the audio files you pick (MP3, M4A, WAV, AIFF, FLAC, OGG), such as your purchases in Downloads, into the active library's incoming folder. They then show up on Sort, without moving the selection or stopping what plays there. The originals stay where they are and are not changed. Unpack ZIP files first; the app doesn't.

A file of the same name in the incoming folder is kept and the copy gets a number (`x (1).mp3`). A file that is already inside the active library is not copied. If a file can't be copied, the others still are, and the app says which failed and why.

## DJ sets

**Sets** (`⌘8`) lists the recordings of your sets, which live in `01 Sets` in Electronic. Commercial has none: there the screen offers **Switch to Electronic**. Files directly in a folder named like a year (`01 Sets/2024`) are listed under that year, newest first, everything else under **To file** on top; on the Mac the icon counts those. The filter searches name, event, style, who played, date and track list. A phone has the screen too, [with less](#on-the-phone).

### Add sets

**Add sets…** copies the MP3 files you pick, for example from a recorder's card, into `01 Sets`, creating the folder if it is missing; while it copies, the button says **Adding…**. The originals are only read. A file of the same name is kept and the copy gets a number (`x (1).mp3`), a file that is already inside the library is not copied, and if one can't be copied the others still are. You can also put files into `01 Sets` in Finder.

### File a set

On the Mac, each file under **To file** has a form. **Save** writes the details into the MP3 and moves it to `01 Sets/<year>/<date> <name>.mp3`, with `-` for characters a file name can't have. Date and name are required; event, style and who played are optional. Nothing changes before you save. **Edit** on a filed set opens the same form; a changed date or name renames the file, and `Esc` or **Cancel** closes it.

The suggested date and name come from the tags of a set filed before, else from the file name: `22-11-24`, `22.11.2024` or `22_11_24` is read with the day first, and `2024-11-22` year first. Without a date in the name, the file's own date is suggested with "Date taken from the file. Check it."

The details are stored in the file's ID3 tags, so they move, are backed up and show in other players with it:

| Detail | Tag |
|---|---|
| Name | Title |
| Who played | Artist |
| Event | Album |
| Style | Genre |
| Date | Recording date (`TDRC`) |
| Stars | Rating (`POPM`), as for tracks |

All other tags, the stars and the audio stay as they are. A save never replaces another file: if the name is taken, choose another one. A file under **To file** that is still growing is refused until it is complete.

**Other formats:** a WAV or other audio file in `01 Sets` is listed with a note and can be played and deleted, but not filed or rated. Convert it to MP3 first.

Click the stars to rate a set; **Delete** moves it to `_BACKUP_ORGANIZE/_TRASH`. `⌘Z` takes back a rating, a deletion and a move or rename by **Save**; the saved details stay in the file.

### Listen

**Play** plays a set in the bar at the bottom. It goes on when you change screens, also if you save it under another name meanwhile, and nothing follows it. Each set continues where you stopped, also after a restart: its row says **Continues at 42:10**, and **Play** starts there, at most 5 seconds off. **Previous** in the bar starts it from the beginning, and so does **Play** once a set was played into its last 30 seconds. The position is remembered on the device that played it, not in the file. A save that renames a set keeps it; `⌘Z` of that save or a rename in Finder loses it, unless the set is playing.

Drawing the waveform of a set of several hours takes about a minute, so the Mac keeps it for recordings over 50 MB in `~/Library/Caches/timosur.genre-sorter/waveforms/`: it shows at once the next time, also after a restart, a rating, new details or a new name.

### Track list

**Edit** on a filed set has a text field for its track list: paste or type one track per line as `Artist - Title` (the dash can also be `–` or `—`, with a space on both sides), optionally starting with its time as `m:ss` or `h:mm:ss`, also numbered or bracketed (`3. [12:30] Bicep - Glue`). The text is saved in the MP3 (lyrics tag, `USLT`) exactly as entered, up to 100,000 characters. **Track list** on the row opens the lines. A line the app can't read is shown as it is.

- A click on a line with a time plays the set from there, and the line that is playing is marked. A time after the end of the set can't be clicked.
- Each line with an artist and a title shows the folder of the sorted track in Electronic it matches, or "Not in library". It matches as [Get music](#get-music) does; tracks still in the incoming folder don't count.
- **Save as playlist** makes a [playlist](#features) named after the set with the matched tracks in the order played, each once: "Saved 2 of 3 tracks as playlist 2024-11-22 einstein." An existing playlist of that name is not changed.

## Phone access

Work with your library from your phone's browser while the files stay on the Mac: sort incoming tracks, look tracks up, rate them, move them back to sorting, resolve duplicates, get new music, add vinyls and listen to your sets. It works in your home network, or over your VPN from outside.

Phone access is on until you turn it off under **Settings → Phone** (`⌘,`) with **Turn off**, and the app remembers that. Cratekeeper then listens on port 4710. It only works while the app is open and the Mac is awake; it doesn't keep the Mac awake. macOS may ask at the first start whether Cratekeeper may accept incoming connections.

### Set up the phone

1. The **Phone** card in Settings shows the address of your Mac, such as `http://192.168.1.20:4710`. Give the Mac a fixed IP address in your router (in UniFi), so the address stays the same.
2. Away from home through a VPN that gives the phone a home address (e.g. UniFi): connect the phone to the VPN first, then open the same address. Cratekeeper doesn't set up the VPN.
3. Open the address in the phone's browser and add the page to the home screen.
4. Open it from the home screen. On the Mac click **Pair a phone**, type the six digits on the phone and tap **Pair**.

To get a code in the shell instead, while phone access is on:

```bash
nc -U ~/Library/Application\ Support/timosur.genre-sorter/phone.sock
```

It prints a new code, which also shows in Settings and replaces the one before. Only your own macOS user can ask for it.

### On the phone

The phone shows the app's own screens and opens with **Sort**. Switch between **Electronic** and **Commercial** at the top; what is open on the Mac stays as it is. At the bottom are **Sort**, **Library**, **Unrated** and **More** with **Duplicates**, **Add vinyl**, **Get music** and **Sets**, and how many tracks or drafts are left on each. Light and dark follow the phone.

The screens work as described above. There are no hotkeys: you tap.

**Sort** shows one track at a time and how many there are, with the waveform, stars, year and all genres below. **Previous**, **Trash** and **Next** stay at the bottom, in reach of your thumb. **List** opens all incoming tracks with search and sort order; a tap on one shows it. **Info** shows its tags, BPM and key. **Create genre** and **To Commercial** (or **To Electronic**) are below the genres. If **Find** has nothing to offer, tap **Search Google**. If the target folder already has a file of that name, choose **Keep both** or **Cancel**; a phone can't overwrite.

**Library** has the three views, covers, the bar above the bottom navigation and the playlists with adding, moving and removing entries, as on the Mac; it doesn't offer **Sync to SD card…**. Playback goes on with the screen locked, and the lock screen controls depend on the browser and the phone. **Library**, **Unrated** and **Duplicates** have the same filters and actions as on the Mac. If a track was moved on the Mac meanwhile, or a duplicate resolved there, nothing is changed, the phone says so and reads the list again.

**Get music** works as [above](#get-music). The Mac does the Bandcamp and Discogs lookups, with its own Discogs token; without one the phone says "Enter the Discogs token on the Mac under Add vinyl to see vinyls and their prices." The shop buttons open in the phone's browser.

**Add files…** sends audio files from the phone (from the Files app, for example) into the incoming folder of the shown library, one after the other, with the progress. A file of the same name there is kept and the new one gets a number (`x (1).mp3`). A file can be at most 1 GB; other kinds of files, hidden ones and names over 200 bytes are refused, and the others are still sent. Keep the page open until it is done: locking the phone or leaving the page can cut the connection. Nothing of a file that didn't arrive complete is listed; the app names it, and you send it again.

**Add vinyl** works [as on the Mac](#add-vinyl), with the drafts, the audio and the finished MP3s on the Mac. The Discogs token is entered there; without one the phone says "Enter the Discogs token on the Mac under Add vinyl." To cut, drag over the waveform with your finger; the phone streams the audio and doesn't load the whole file first.

**Record** uses an audio input of the Mac, not the phone's microphone: connect the turntable there and pick its input on the phone, which shows level and length. The recording goes on when you lock the phone, lose the connection or close the panel. To find it again, open **Add vinyl**, which names it and has **Open**, and tap **Stop**; the audio is then saved as that track's snippet. It ends by itself after 60 minutes, and **Stop** still saves it. One recording runs at a time, from the Mac or a phone; another is refused with "Already recording." A phone stops only recordings a phone started. While a recording runs for a draft, whoever started it, that draft can't be finished or deleted, on the Mac or a phone: the app says "A recording for this draft is running. Stop it first." A recording that ended by itself (at its limit, or because `ffmpeg` stopped early) and wasn't stopped yet also holds off **Finish**, on the Mac too: the app says "A recording for this draft has ended and is not saved yet. Stop it first." Stopping it on the device that started it (**Stop it** when its track is no longer in the draft) or restarting the app clears it; **Delete draft** takes its audio along into the trash. After you choose another library folder on the Mac, a phone's recording in the old one ends the next time a phone shows **Add vinyl**; its audio stays in the draft's folder. Quitting Cratekeeper ends a recording. The draft keeps its snippets, and the audio stays in the draft's folder without becoming a snippet. If macOS hasn't allowed Cratekeeper the microphone yet, it asks on the Mac.

**Sets** lists and filters the [sets](#dj-sets) of Electronic, plays them, opens their track lists, where a tap on a line plays from there, and rates them with undo. A set plays without being loaded whole, and the phone remembers its own place in it. Sets still to file are listed by their file names, with "File sets on the Mac." Filing, **Edit**, **Add sets…**, **Save as playlist** and **Delete** are only on the Mac. Playing a track on **Sort** pauses the set; **Play** on its row or in the bar goes on where it was.

**Undo** at the top takes back the last move, trashing or rating made from a phone in the shown library, on whichever screen, step by step, while the app is running, also after you closed the page. It never takes back what you did on the Mac, and `⌘Z` on the Mac never takes back what a phone did. A file sent from the phone isn't a step, and neither is creating a genre or anything done on **Add vinyl**; trash an unwanted track on **Sort**, and find a deleted draft in the trash folder. After you choose another library folder on the Mac, the steps made in the old one are dropped once you change something from a phone.

Only on the Mac are **Vinyls**, stickers, exports, backup, **Settings**, the Discogs token, choosing folders, creating a missing incoming folder, adding, filing, editing and deleting sets, and overwriting a file.

If the audio stops loading, **Sort** loads it once more by itself and then offers **Reload audio**. If a format can't be played on the phone, the page says so and you can still sort the track.

When the Mac can't be reached, the page says so and offers **Try again**. It never sends an action a second time by itself: once the Mac is back it shows what became of it, or says that the connection was lost and to check the list first.

The Mac's lists follow what you do on the phone. What plays on **Sort** keeps playing unless you sort that very track.

### Who gets in

- A phone gets in only with the code that **Pair a phone** shows. A code works once, for 5 minutes, and stops working after 5 wrong entries. Without pairing, the app only hands out the empty page. **Unpair all** removes every paired phone at once.
- Requests from public internet addresses are refused, also from a paired phone.
- A paired phone can, in both libraries: play the incoming and sorted tracks, rate them, move them into a genre, back to sorting or to the other library, move them to the trash, resolve duplicates and create genres. In Electronic it can also list the sets in `01 Sets` with their track lists, play them and rate them; it can't move, trash, add or edit them. It can send audio files into the incoming folder, and look up Spotify playlists, Bandcamp with its prices, and vinyls and their prices on Discogs, with the Mac's token, which the phone never gets. On **Add vinyl** it can search Discogs, create, edit, delete and finish drafts, cut their audio, and record from any audio input of the Mac, its microphone included, and listen to the result. It can't overwrite or delete a track of the library for good: trashed files and deleted drafts stay in `_BACKUP_ORGANIZE/_TRASH`. Within a draft, as on the Mac, a new snippet replaces the old one, and **Finish** removes the draft with its recordings.
- The connection is plain HTTP. The VPN encrypts the way from outside, but inside your home network someone who reads the traffic could take over the phone's access, and with it everything a paired phone can do. **Unpair all** ends that.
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

## Sync to SD card

Puts a chosen part of a library on the SD card of an offline MP3 player and keeps the card up to date without copying everything again. On the Mac, **Sync to SD card…** on Library (not on the phone) opens a panel:

1. **Pick folder…**: a folder on the SD card. A folder that doesn't exist (card not inserted) is answered with "<folder> is not connected. Insert the SD card and try again.", and a folder on the library's own disk with "Pick a folder on the SD card. <folder> is on the same disk as the library."
2. Tick the genres to copy (in Electronic each genre also by its years) and the playlists. In Electronic, **01 Sets** is among them: ticked as a whole it copies all MP3 sets, also those still to file, and by year only that year's. A playlist's tracks are copied even when their genre isn't ticked.
3. **Check** shows what would happen before anything is written, for example "Copies 12 tracks (96 MB), removes 3 from the card. 1,840 MB free." If the tracks don't fit, **Sync** stays disabled with "Not enough space on the card: <needed> MB needed, <free> MB free." If the free space can't be read it says so and **Sync** is still allowed.
4. **Sync** copies, with progress in the status bar, and ends with "Synced n of m tracks." plus "k failed: file: reason" for files the card couldn't store. If the card is pulled out, it says "The SD card is no longer connected. Synced n of m tracks."; run it again to continue.

Your folder, genres, years and playlists are remembered per library. The panel opens with the last card folder and checks it at once.

It writes to `<card folder>/Cratekeeper/<Electronic|Commercial>/` with the library's own folder layout and each playlist as `Playlists/<name>.m3u` (paths relative to the file; missing entries left out). A track is copied only when the card has none at that path or one of another size or modification time (2 seconds apart is the same). Files no longer ticked are removed from that folder of the card, and nothing else on the card is touched, also not the other library's folder. It only reads your library, writes every file under a temporary name and renames it when whole, so an interrupted sync leaves no half-written file.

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
4. When every track has a snippet, **Finish** writes `[VINYL 000123-A1] Artist - Title.mp3` per track into the incoming folder and removes the draft; audio in it that never became a snippet goes to the trash. The title tag is `[VINYL 000123-A1] Title`, so the record ID shows on the CDJ. Genre and rating are left for you to set while sorting.

Finished vinyls are just these MP3 files; there is no separate database. The **Vinyls** screen (`⌘5`) reads them from the library, groups them by record ID and shows where each track is sorted. **Delete record** moves all of a record's tracks to `_BACKUP_ORGANIZE/_TRASH`, like Delete in Sort. Trashed tracks no longer count as "already added", but their record ID is never handed out again, since it may already be on a sticker.

**Delete draft** moves the draft with its audio to `_BACKUP_ORGANIZE/_TRASH/draft-000123` (with a number if that name is taken). A change is never saved over a newer one: if the draft was changed since you opened it, nothing is saved and the app says "This draft was changed on another device. Open it again." A draft that was finished or deleted meanwhile is not created again; the app says "This draft no longer exists." If that happens on another device while the draft is open, it stays open with what you typed until you close it. After a save that failed, **Finish** saves again first and finishes only if that save works; otherwise it says why. A snippet is saved only for the track it was cut for: if another device removed or moved that track meanwhile, so that another position is in its place, nothing is saved and the app says the draft was changed; two tracks with the same or an empty position can't be told apart. A title or artist corrected elsewhere doesn't stop it. When a whole recording can't be saved as a snippet, for whatever reason, the message says where its audio still is, unless the draft no longer exists. **Finish** moves such audio, every `source-…` file left in the draft's folder, to `_BACKUP_ORGANIZE/_TRASH/draft-000123` (with a number if that name is taken) before it removes the draft; if that fails, nothing is finished.

Drafts survive restarts. The list is read again when you return to the window, so snippets another program put into a draft show up; close and open a draft that was open meanwhile. Each draft is a folder `<library root>/_VINYL/drafts/<id>/` with a `draft.json` and the cut snippets:

```json
{
  "id": "000123",
  "discogs_id": 123, "discogs_url": "https://www.discogs.com/release/123",
  "revision": 4, "created": 1766650000000,
  "artist": "Definition", "title": "Lux EP", "label": "Definition:Music", "catno": "DEF016", "year": "2019",
  "format": "Vinyl, 12\", EP", "styles": "Deep House", "notes": "", "cover_url": "https://…",
  "tracks": [{ "position": "A1", "artist": "Definition", "title": "Raven", "snippet": "snippet-1735000000000.mp3" }]
}
```

Every field is optional; `revision` counts the changes, and `created` is when the draft was made, in milliseconds, so a change meant for a deleted draft never reaches a new one that got its ID. A track's `snippet` is a file in the same folder whose name starts with `snippet-`, or `null` when it still needs one. `notes`, `discogs_url`, `format` and `styles` end up in the MP3's comment.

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

- `Space`: play/pause the selected track on Sort, what plays in the bar on Library and Sets, or the vinyl track or snippet you are playing
- `←` / `→`: seek back/forward 10 seconds
- `N` / `P`: next/previous track
- `Cmd/Ctrl+→` / `Cmd/Ctrl+←`: next/previous track of the bar on Library and Sets
- `Enter`: move selected track into the first quick slot genre
- `1`–`9`: move selected track into that quick slot genre
- `Delete` / `Backspace`: move selected track to `_BACKUP_ORGANIZE/_TRASH`
- `1`–`5` on the Unrated screen: rate the track
- `Cmd/Ctrl+Z`: undo last move (also to the other library), filing a set, delete, or rating on Library, Sets or Unrated
- `Cmd+1` … `Cmd+8`: Library, Sort, Duplicates, Unrated, Vinyls, Add vinyl, Get music, Sets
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

### The tour above

`npm run tour` makes `docs/tour.gif` again. It opens the app's real screens with a made-up library (`src/tour/`), so no picture shows your own music, and needs `ffmpeg` and Apple's command line tools. If a screen asks for something the made-up library doesn't have, it stops and says what to add.

## Releasing

On `main`, with everything committed and pushed:

```bash
npm run release 0.7.0
```

It sets the version, makes the tour in this README again, commits both, pushes `main` (which runs all checks) and then pushes the tag `v0.7.0`. The `release` workflow builds the app for Apple Silicon and Intel and publishes the `.dmg` files as a GitHub Release.

## License

GPL-3.0-or-later, see [`LICENSE`](LICENSE).

The rekordbox database access uses crates from [rbxport](https://github.com/chrisle/rbxport) (`rbl-db`, `rbl-core`, `rbl-anlz`), which are GPL-2.0-or-later and used here under GPL-3.0-or-later. The source for each release is this repository at its tag; `src-tauri/Cargo.lock` pins the exact rbxport commit.
