# Proposal

## Why

The phone plays the library only while the Mac is awake with Cratekeeper open. In the car the Mac is usually off. The user already backs the library up to a NAS and runs a Kubernetes cluster that the phone reaches over the UniFi VPN, so the music is there; what is missing is something that plays it, and a backup that is always current.

## What Changes

- **A listening page without the Mac**: Cratekeeper's own Library screen (By genre, Recently added, Playlists, covers, stars, queue player, lock screen), read-only, at an HTTPS address in the home network. A standard web server in the cluster serves it from the backup on the NAS. It goes on the phone's home screen next to the page that needs the Mac.
- **Downloads**: a genre, Recently added or a playlist can be kept on the phone. It then plays without VPN or mobile data, and the page brings it up to date whenever it is opened with a connection.
- **Automatic backup** (off until turned on in Settings): while the app is open and the share is connected, both libraries are backed up at start and every 15 minutes. If a run would remove more than a quarter of a backup, it stops and leaves the decision to the "Back up" button, which stays.
- **BREAKING: the backup has the Mac's folder structure**: `<backup folder>/Electronic/` and `<backup folder>/Commercial/` are plain copies of the library folders, so `~/Music/Library/` on the Mac matches `Music/Library/` on the share. What Cratekeeper needs besides (replaced files, the index, the page) is in one folder next to them, `_Cratekeeper/`. The existing `Cratekeeper Backup` folders are left as they are and no longer updated; the first backup in the new layout copies everything once.
- **Recently added and playlists carry over**: each backup writes an index with what the Mac knows about every track, including the date it was added, which a copied file loses. Playlists are already in the library folder (`playlists.json`) and are read from the copy.

Electronic (`Genre/Year`) and Commercial (`Genre`) behave the same: both are backed up and both can be played and downloaded.

### Out of scope

- Changing anything from the listening page: rating, sorting, deleting, editing playlists. That needs the Mac.
- A login on the listening page. It is reachable only from the home network and the VPN; see design.md.
- Navidrome, CarPlay apps, waking the Mac, streaming in a lower quality, auto mix on the phone.
- Moving or deleting the old backup folders, and cleaning up replaced files.
- Connecting the file share automatically.

## Capabilities

### New Capabilities
- `away-listening`: playing the backed-up libraries on a phone while the Mac is off, and keeping parts of them on the phone.

### Modified Capabilities
- `music-libraries`: "Backup per library" gets the new folder layout; automatic backup and the index for listening are added.

## Impact

- **Backend**: `src-tauri/src/backup.rs` (layout, index, page files). No new dependency.
- **Frontend**: a third page `listen.html` with `src/listen/`, next to `index.html` and `phone.html`; a read-only mode for the Library screen; a backup timer and a Settings row; `vite.config.ts`.
- **Homelab repo** (`~/code/homelab`, a separate repository): one nginx deployment with a read-only mount of the share, and a route `cratekeeper.home.timosur.com`.
- **Disk**: the first backup in the new layout copies about 20 GB for Electronic once more. The old copy stays until the user deletes it.
- **Docs**: `docs/guide.md` (backup, a new section on listening without the Mac), `AGENTS.md` (file map, threat model).
