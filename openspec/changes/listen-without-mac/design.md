# Design

## Context

See proposal.md for the motivation. What shapes the approach:

- `backup.rs` mirrors the active library one way to a mounted share, copies through `.partial`, and moves what it replaces to `Removed/<date>`. It is started by hand, per library, from `App.tsx`; the folder and the library roots are in the window's `localStorage`.
- The screens reach their data only through `src/shared/backend.ts`. Two versions exist: Tauri and the paired phone.
- `Recently added` sorts by `created_epoch`, the file's creation date on the Mac. A copy on the share doesn't have it: `copy_to_partial` keeps only the modification date.
- `playlists.json` is in the library root, so the mirror already includes it.
- The Mac's phone page runs over plain HTTP. Service workers need HTTPS, so offline use is impossible there. The homelab's gateway serves `*.home.timosur.com` with a wildcard certificate, and a network policy admits only `192.168.0.0/16` and the cluster itself.
- The share `//192.168.1.26/home` has an empty `Music/Library/`. The current backup is in `Music/02 Electronic Backup/Cratekeeper Backup/`, 1,408 files; walking it from the Mac took 6 seconds. Commercial has no backup yet.

## Goals / Non-Goals

**Goals:**
- No server code of our own: everything the page needs is files.
- One Library screen for the Mac, the paired phone and the listening page.

**Non-Goals:**
- Access from outside the home network without the VPN.
- Instant updates: up to 15 minutes behind, and only while Cratekeeper is open.

## Decisions

### 1. A static web server reads what the backup writes

The Mac knows everything the page shows, and it is awake whenever something changes. So the backup writes it down, and a stock nginx serves it read-only.

```
Mac                               NAS: Music/Library/                  Cluster
~/Music/Library/Electronic  ───▶  Electronic/                    ┐
~/Music/Library/Commercial  ───▶  Commercial/                    │     nginx (read-only mount)
                                  _Cratekeeper/                  ├───▶ https://cratekeeper.home.timosur.com
                                    Electronic/index.json        │            │ UniFi VPN
                                    Electronic/Removed/<date>/   │            ▼
                                    Commercial/…                 │     phone, home-screen page
                                    page/                        ┘     (kept tracks in IndexedDB)
```

Alternatives:
- **Cratekeeper's backend in a container**: `src-tauri` is tied to Tauri and macOS (Keychain, `/bin/df`, `MetadataExt`, rekordbox). Splitting it is a large change for four read calls.
- **Navidrome**: works and has CarPlay apps, but it is a second user interface, and v0.66.0's source has no handling of the MP3 rating frame, so stars are lost. The user chose Cratekeeper's own page.

### 2. Folder layout, and no migration

Per library `<backup>/<Electronic|Commercial>/`; everything else in `<backup>/_Cratekeeper/`. Names come from the library, as on the SD card, not from the Mac's folder name.

`_Cratekeeper/<Library>/` is created before the first copy and marks the folder next to it as ours. If `<backup>/<Library>` has files and the marker is missing, the backup refuses: mirroring would otherwise move the user's own files to `Removed`. A backup interrupted before its index is recognised by the same marker.

The old `Cratekeeper Backup*` folders are not converted. Copying again costs time once and can't damage the only existing backup, and the user wants another parent folder (`Music/Library`) anyway.

If a backup stops halfway: as today, finished files stay, `_Cratekeeper/<Library>/.partial` is overwritten next time, and nothing on the Mac is touched. To undo a replaced or removed file, copy it back from `Removed/<date>`.

### 3. The index

`_Cratekeeper/<Library>/index.json`: `{ "version": 1, "written": <epoch>, "incoming": "00 New", "tracks": [LibraryTrack…] }`, from `library_mp3s` with `path` made relative to the root and `tags` empty, as the screens already get it.

- Written after the mirror, through `.partial` and a rename. A track is listed only if `is_backed_up` holds for its copy, so a failed copy doesn't show up as a track that can't play.
- `written` is the time of the backup and changes each time; the file is about 600 KB for Electronic.
- If the mirror ends with an error, the earlier index stays.
- Between moving a file and writing the index, the page can meet a 404. The player already skips such a track with a message.

`Recently added` then works unchanged, because `created_epoch` is the Mac's.

### 4. The backup also delivers the page

The app carries `listen.html` with its assets like `phone.html`. A backup copies them to `_Cratekeeper/page/`: assets first, then the HTML, then it removes assets no longer named. So page and index always come from the same version, and the cluster needs no image, registry or pipeline of ours. The repository is private, so an image would also need a pull secret. A development build leaves the page as it is: there Tauri's asset resolver (2.11.5) reads whatever is in `dist`, so a trial run could put an old page on the real share. `cfg!(dev)` or `debug_assertions` decides; the copying itself takes the assets as a parameter, so tests reach it.

Trade-off: whoever can write to the share can change the page. They can already change the music.

### 5. nginx

`deploy/listen/nginx.conf` in this repository is the reference; the homelab repository uses it in a ConfigMap. Only these are served, everything else is 404:

| URL | File |
|---|---|
| `/`, `/listen-sw.js`, `/assets/*` | `_Cratekeeper/page/` |
| `/api/<Library>/index.json` | `_Cratekeeper/<Library>/index.json` |
| `/api/<Library>/playlists.json` | `<Library>/playlists.json` |
| `/music/<Library>/<path>.mp3` | the MP3, unless its first folder starts with `_` or `.` |

`gzip` for JSON, JavaScript and CSS (the index is about 600 KB for Electronic's 1,300 MP3s), `limit_except GET`, `nosniff`, `no-cache` for the page, index and playlists, and the phone page's Content-Security-Policy plus `media-src 'self' blob:` and `worker-src 'self'`. nginx answers range requests for static files, which seeking needs.

### 6. No login

The gateway's network policy admits the home network and VPN only, the mount is read-only and the page can't change anything. So the exposure is that someone in the home network can listen, and could read the track list. The Mac's pairing guards far more (moving, trashing, recording from the microphone). If that is not wanted later, Envoy Gateway can require a login in front of it without a change here.

### 7. The page: a third backend

`src/listen/backend.ts` implements `Backend` with `onMac: false` and a new flag `readOnly: true`; the other two set it to `false`. Paths are `/Electronic/Techno/2024/a.mp3`.

| Call | Answer |
|---|---|
| `library_mp3s` | tracks of the index |
| `playlists_load` | `playlists.json`; none if 404 |
| `track_cover` | read from the MP3's ID3v2 tag: 10 bytes for its size, then the tag, at most 1 MB as on the Mac |
| `track_waveform` | rejected; the bar then shows only progress, as it does today when a waveform fails. Decoding a track needs `waveform.rs`, and storing one per track is not worth it here |
| `check_library_root` | whether the index can be read (the player asks this after a lost connection) |
| anything else | rejected: "This needs the Mac." |

**Names with accents.** 12 Electronic MP3s have decomposed names (NFD) on the Mac. The Mac lists every accented name on the share as NFD, also one that is composed (NFC) in the library, so it converts names on the way; the share most likely holds NFC (unverified, task 1.3). nginx compares bytes. So `fileUrl` normalizes to NFC, and the page normalizes index paths and playlist entries to NFC when it reads them, so both match each other and the keys of kept tracks. The index itself keeps the Mac's spelling. If task 1.3 shows another form on the share, use that one.

Reading covers in the page keeps the backup free of a second file per track and works the same for a kept track. Tags are untrusted: sizes are checked against the bytes at hand, only `image/jpeg`, `image/png` and `image/webp` are accepted, and anything odd means no cover.

`src/listen/ListenApp.tsx` is small: library switch, "As of …", the connection note, `LibraryPage` and `NowPlaying`. It doesn't use `App.tsx`, whose screens need the Mac. `player.ts` asks `gone` with a fetch on `fileUrl`, which works here unchanged.

`readOnly` hides, in `LibraryRow` and `PlaylistsView`, the actions listed in the spec, and makes the stars plain text ("4 of 5 stars"). `LibraryPage`'s intro text leaves out deleting and rating.

### 8. Kept tracks

In IndexedDB: `tracks` (key: path; value: size, `modified_epoch`, Blob with type `audio/mpeg`), `lists` (kept lists as `Electronic/genre/Techno`, `Electronic/recent`, `Electronic/playlist/Car`), and `answers` (last index and playlists per library).

- `src/listen/kept.ts` holds the rules without a browser: from index, playlists, kept lists and stored tracks it computes what to load and what to remove. A track is current if size and `modified_epoch` match.
- Loading: one at a time, only while the page is open, since iOS has no background downloads for web pages. The whole answer is read, its length compared with the index, then stored in one transaction. A changed track is overwritten only then.
- Removal happens only after index and playlists were read successfully in this session.
- Playing: at start and after each load, the page makes an object URL per kept track. `fileUrl` must answer at once, so it looks the path up in that map and otherwise gives the server's URL.
- Without a connection, `library_mp3s` and `playlists_load` answer from `answers`, reduced to kept tracks. The screens need no offline mode.
- `navigator.storage.persist()` is asked for on the first "Keep on this phone". WebKit documents about 60 % of the disk per site, also for home-screen pages.

`public/listen-sw.js` caches only the page and its assets: page from the network first, then the cache; assets from the cache first. It leaves music alone. Serving audio through a service worker needs hand-made range answers and has been reported to hang on iOS.

### 9. Automatic backup in the window

A timer in `App.tsx`, next to `backUp`, because roots and folder are there. Each run takes the libraries in turn, gets the root from `detect_library_root` with the remembered folder, and skips a library that isn't `ready`. It shares `backingUpRef` with the button. A share that isn't connected is silent only for the timer: `backup_library`'s "is not available" and "same disk" checks move into a command `backup_available` that the timer asks first.

Before it changes anything, an automatic run counts the files of the backup that are no longer in the library, which `mirror` works out first anyway. Above a quarter it returns without a change; the button passes no limit. This matters more than before: a wrong folder or a lost genre would otherwise reach the backup, and then the phone's kept tracks, without anyone clicking. Sorting more than a quarter of a library at once stops it as well, which one click solves.

The dates of the last complete backups are remembered together with the backup folder they belong to, so another folder starts at "never".

Default off: the folder chosen today would otherwise get a new 20 GB copy right after the update.

macOS may slow the timer of a hidden window (unverified). A late run is harmless.

### 10. UI

- **Settings → Backup folder** (existing card row): below the path "Electronic: 25 Dec 2026, 14:02. Commercial: never."; a second row "Back up automatically" with "Turn on"/"Turn off", like the Phone row. Disabled without a folder, with "Choose a backup folder first."
- **Listening page**: one column like Library on the phone. At the top the switch Electronic / Commercial, below it "As of …" or the connection note with "Try again" (`role="status"`). In each card's header, below the track count: "Keep on this phone (96 MB)", then "5 of 12 on this phone" and "Remove from this phone". Loading: "Reading the library…". Empty: the Library screen's own texts. All are buttons, reachable by keyboard, at least 44 px high.

## Risks / Trade-offs

- [iOS may fail to play object URLs from IndexedDB with the screen locked, or lose them after a restart; WebKit has had several such bugs] → Checked first, on the user's iPhone, with a throwaway page (task 1.1) before anything is built on it. Fallback: the Cache API, with the service worker answering ranges. If neither works, stop and ask; streaming remains.
- [iOS can delete a site's data when space runs low] → `persist()`, and the page counts what is really there and loads the rest again.
- [Every change of a rating changes the MP3, so automatic backups put a full copy of it into `Removed`, which is never cleaned up] → As today, only more often. README says so.
- [Without VPN, a request to a home address can hang instead of failing] → If the server hasn't started to answer after 5 seconds, the page shows what is kept. Once an answer has started, it may take as long as it needs.
- [The VPN's address range or DNS may not reach the gateway] → Checked from the phone in task 1.2. The policy admits only `192.168.0.0/16`.
- [The cluster's SMB user may not see the `home` share] → Task 1.3. Ansible mounts the same share with the NAS credentials of the iSCSI driver. The volume names the existing secret `smb-creds` in `kube-system`; no secret of its own is needed.
- [Two icons on the home screen: one needs the Mac, one doesn't] → Different names: "Cratekeeper" and "Crates".

## Migration Plan

1. Release the app. Nothing changes until the user backs up.
2. In Settings choose `Music/Library` on the share, click "Back up" in both libraries, then turn on "Back up automatically".
3. Deploy nginx from the homelab repository. It needs both `_Cratekeeper/page` and an index, so step 2 comes first.
4. Open the address on the phone, add it to the home screen, keep a list.
5. Once satisfied, the user deletes `02 Electronic Backup` by hand.

Rollback: remove the nginx app from the homelab repository; an earlier app version goes on with its own `Cratekeeper Backup` folder, which was never touched.
