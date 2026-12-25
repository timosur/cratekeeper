# Proposal

## Why

Sorting new tracks means listening to each one, rating it and picking a genre. Today that only works at the Mac. The user wants to do it from the phone, at home or on the way, while the library stays on the Mac. Their UniFi VPN already lets the phone reach the Mac.

## What Changes

- **Phone access**, on by default and turned off in Settings: while it is on and the app is open, the Mac serves a web page for the phone. The page can be added to the iPhone's home screen.
- **Pairing**: a phone gets in only after typing a code that the Mac shows. Paired phones can be removed on the Mac.
- **Sort on the phone**, for both libraries: list and play the incoming tracks, rate them, move them into a genre, move them to the trash, and undo what was done on the phone.
- The Mac's lists follow what the phone does, without interrupting playback on Sort.
- Moves, ratings, undo and rekordbox exports no longer overlap, whether they come from the Mac or the phone. A move also stops when a file with the same name appeared at the target after the check, instead of replacing it.

Electronic and Commercial both work on the phone. Electronic needs a year for a move, Commercial does not, as on the Mac.

**Out of scope:**

- A native iOS app, SSH, and use while the app is closed or the Mac sleeps.
- Setting up the VPN or access from the open internet.
- HTTPS. The VPN encrypts the way from outside; inside the home network the connection is plain HTTP.
- Library, Unrated, Duplicates, Vinyls, Get music, backup and rekordbox export on the phone.
- On the phone: moving to the other library, creating genres, finding a year on MusicBrainz, the waveform, overwriting a file, and working offline.
- One undo history shared by Mac and phone.

## Capabilities

### New Capabilities

- `phone-access`: turning phone access on and off, pairing, and sorting incoming tracks from a phone's browser.

### Modified Capabilities

- `music-libraries`: adds that changes to library files never overlap, and that a move never replaces a file the user was not asked about.

## Impact

- **Backend**: new module `src-tauri/src/phone/`; a shared lock in the commands that change library files (`moves.rs`, `tags.rs`, `export/`, `vinyl/`).
- **Frontend**: second page `phone.html` with `src/phone/`; a Phone card in `SettingsPage.tsx`; `App.tsx` listens for changes made on the phone.
- **Dependencies**: `axum`, `hyper`, `hyper-util`, `tokio`, `tower-http` with file serving, `getrandom` and `sha2`. All but `axum` are already in `Cargo.lock` through other crates.
- **Security**: the app accepts network connections for the first time. The threat model in `AGENTS.md` gets requests from the network as an untrusted source.
- **Docs**: `README.md`, `AGENTS.md`.
