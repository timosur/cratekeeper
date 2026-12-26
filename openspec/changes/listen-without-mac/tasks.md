# Tasks

## 1. Verify what the design relies on

- [ ] 1.1 iPhone check with a throwaway page, not committed, on an HTTPS address in the home network: store ten MP3s as Blobs in IndexedDB, add the page to the home screen, turn off Wi-Fi and mobile data, close and reopen it, play them through one audio element with the screen locked, seek, and check that the next one follows. Done when the result is in design.md under Risks. If it fails, try the fallback named there; if that fails too, stop and ask the user.
- [ ] 1.2 On the phone over the UniFi VPN on mobile data, open an existing `https://*.home.timosur.com` service. Done when it loads without a certificate warning; otherwise note in design.md whether DNS or the gateway's `192.168.0.0/16` rule is in the way.
- [ ] 1.3 In the cluster, mount `//192.168.1.26/home` with `subDir: Music/Library` read-only in a temporary pod with the `smb-creds` secret, list it, check that writing fails, compare the bytes of accented names (`ls | grep Muy | xxd`; upload a test file from the Mac first if the folder is still empty) and of a name with `"`, and remove the pod and the test file. Ask the user before creating it. Done when the working volume settings and the form of the names (NFC or NFD) are in design.md.

## 2. Backup layout

- [ ] 2.1 `backup.rs`: mirror to `<backup>/<Library>`, with `Removed` and `.partial` under `_Cratekeeper/<Library>/`, and the marker check with the spec's message. Tests: both libraries get the Mac's structure and don't touch each other's; a moved and a changed track end up under `Removed/<date>`; a foreign `Electronic` folder is refused and unchanged; an old `Cratekeeper Backup` is unchanged; a backup interrupted before its index is accepted again; a leftover `.partial` doesn't matter. Keep the existing mirror tests, adapted to the paths.
- [ ] 2.2 `docs/guide.md` "Back up to a NAS": new layout, choosing `Music/Library`, the old folder is no longer used and can be deleted, `Removed` and how to restore. Verify the paths against the tests of 2.1.

## 3. Index and page files

- [ ] 3.1 `backup.rs`: write `index.json` after the mirror. Tests, for Electronic and Commercial: the creation date is the Mac's although the copy is newer; a track whose copy failed is not listed; paths are relative and the text holds no part of the root; when the mirror fails or the index can't be written, the earlier index is unchanged.
- [ ] 3.2 `listen.html` and `src/listen/main.tsx` as an empty page; `vite.config.ts` builds it and its no-Tauri check covers it as well as `phone.html`. Verify with `npm run build`, and that an import of `@tauri-apps/api` in `src/listen/` fails the build.
- [ ] 3.3 `backup.rs`: copy the page's files to `_Cratekeeper/page/`, sharing with `phone/page.rs` the rule for which files a page names. Tests: assets, page and `listen-sw.js` arrive; an asset no longer named is removed; unchanged files are not written again; without assets, and in a development build, the earlier page stays.

## 4. Automatic backup

- [ ] 4.1 `backup_available` in `backup.rs`, used by `backup_library` too. Tests: a missing folder and one on the library's disk are not available, and `backup_library` still gives today's messages.
- [ ] 4.2 `backup_library` takes an optional limit for removals, checked before anything changes. Tests: over a quarter gone changes no file and no index and gives the spec's message with both numbers; exactly a quarter runs; without the limit it runs; an empty backup runs.
- [ ] 4.3 The run over both libraries as a module without React (`src/library/autoBackup.ts`), and its timer in `App.tsx`. Tests with a fake `call`: both libraries in turn; nothing when off, without a folder or when not available; a library that isn't ready is skipped silently; the run passes the limit and the button doesn't; Commercial is backed up although Electronic was stopped; no second run while one is running; a failed file gives "Backup of Electronic incomplete: …"; off by default when a folder was already chosen.
- [ ] 4.4 `SettingsPage`: "Back up automatically" and the dates of the last complete backups. Tests for the text with a date, with "never", unchanged after a failed or incomplete backup, and "never" after choosing another folder.
- [ ] 4.5 `docs/guide.md`: automatic backup, when it stops and asks for a click, that it needs the app open and the share connected, and that `Removed` grows with every rating. Verify the labels against the screen.

## 5. Listening page, streaming

- [ ] 5.1 `readOnly` in `src/shared/backend.ts` and in all three backends; `LibraryRow`, `PlaylistsView`, the stars and `LibraryPage`'s intro follow it. Tests: with `readOnly` none of the spec's actions is rendered; without it both existing versions are unchanged.
- [ ] 5.2 `src/listen/id3.ts`: the cover from an ID3v2.3 or 2.4 tag. Tests: a front cover, no cover, UTF-16 description, a frame longer than the tag, a tag over 1 MB, a type that isn't a picture, and random bytes give a cover or null and never throw.
- [ ] 5.3 `src/listen/backend.ts` with the calls of design section 7. Tests with a fake fetch: the index as `library_mp3s` in Electronic and Commercial; Recently added follows the date added; playlists in their order and none for 404; `fileUrl` encodes `#`, `?`, `%` and umlauts; a name in NFD in the index and NFC in a playlist, and the other way round, is one track with one address; no backup gives "Commercial has no backup yet. Back it up on the Mac."; an unknown command is refused; an index of an unknown version says "Update the page: close it and open it again."
- [ ] 5.4 `ListenApp.tsx`: library switch, "As of …", `LibraryPage`, `NowPlaying`, home-screen name "Crates". Tests: the date text; a 404 while playing gives "Skipped <file>: not in the library any more." and goes on; the bar shows progress and seeks without a waveform.
- [ ] 5.5 `deploy/listen/nginx.conf` and `deploy/listen/check.sh`, which starts it on a temp folder and checks with `curl`: page, index (compressed), playlists, an MP3 with a range (206) and one with an accent in its name are served; `rekordbox.xml`, `_BACKUP_ORGANIZE`, `_VINYL`, `Removed`, `..` and `%2e%2e` give 404; PUT, POST and DELETE are refused. Done when the script passes; it says so and fails when nginx is missing.
- [ ] 5.6 `docs/guide.md`: new section "Listen without the Mac" with what it needs, the nginx configuration and who can reach it. `AGENTS.md`: file map, and in the threat model the listening page, its server and tags read in the browser. Verify by following the section with the server of 5.5.

## 6. Keep on this phone

- [ ] 6.1 `src/listen/kept.ts`: the rules of design section 8. Tests: what to load and remove for a genre, Recently added and a playlist; a track in two lists stays; a changed track is loaded but not removed; a deleted playlist frees its tracks; nothing is removed without a freshly read index and playlists; tracks missing from the store are loaded again.
- [ ] 6.2 `src/listen/store.ts` (IndexedDB) and the loader. Tests with a fake store and fetch: a short answer is not stored; a stop after 5 of 12 goes on with 7; a full phone stops with "No room left on this phone. 5 of 12 tracks are on it." and keeps the 5; one track loads at a time.
- [ ] 6.3 Offline answers in `src/listen/backend.ts`: 5 seconds for the start of an answer, last index and playlists reduced to kept tracks, object URLs in `fileUrl`, covers from the Blob. Tests: only kept tracks in all three views; a partly kept playlist has no missing entries; a server error counts as no connection; an index that starts in time and arrives slowly doesn't; everything is back after "Try again"; the two connection texts of the spec.
- [ ] 6.4 The buttons in the card headers and the counts. Tests: "Keep on this phone (96 MB)", "5 of 12 on this phone", "Remove from this phone"; a filtered card keeps all its tracks and shows their size; not rendered on the Mac or the paired phone.
- [ ] 6.5 `public/listen-sw.js`, registered by `src/listen/main.tsx`. Tests with fake caches: the page comes from the cache without a network and from the network with one; assets of an earlier version are dropped; requests for `/music/` and `/api/` are not touched.
- [ ] 6.6 `docs/guide.md`: keeping lists, that the page must stay open while loading, and that iOS can clear storage. Verify the texts against the screen. `npm run check` passes.

## 7. Homelab

- [ ] 7.1 In `~/code/homelab`, on a branch: `apps/cratekeeper/` (namespace, read-only volume from 1.3 that uses `smb-creds` in `kube-system`, ConfigMap with `deploy/listen/nginx.conf`, deployment with a pinned nginx image, service), `apps/_argocd/cratekeeper-app.yaml`, `networking/httproutes/home/cratekeeper.yaml` for `cratekeeper.home.timosur.com`, and both kustomizations. Verify with `kubectl kustomize` on each folder.
- [ ] 7.2 With the user's go-ahead and after both libraries are backed up: push, let ArgoCD sync, and run the requests of 5.5 against the real address. Done when the results match.

## 8. Manual checks

- [ ] 8.1 Manual: choose `Music/Library` on the share, back up both libraries, turn on automatic backup, rate a track, hide the window, and check that the change arrives within about 15 minutes.
- [ ] 8.2 Manual: with the Mac off, on the iPhone over the VPN on mobile data: play from each view in both libraries, lock the phone, and check next, previous and the cover on the lock screen.
- [ ] 8.3 Manual: keep a playlist and a genre, turn on flight mode, restart the phone, and play both in the car over Bluetooth.
- [ ] 8.4 Manual: add a track to the kept playlist on the Mac, wait for the backup, open the page and check that it loads.
- [ ] 8.5 Manual: look and feel of the listening page and the Settings rows in light and dark, at 375 px and held sideways.
