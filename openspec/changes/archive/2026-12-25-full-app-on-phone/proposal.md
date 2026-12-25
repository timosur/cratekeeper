# Proposal

## Why

The phone can only sort incoming tracks. Everything else a DJ does with the library between two gigs (looking a track up, rating, resolving duplicates, getting new music, adding a vinyl) still needs the Mac in front of them.

## What Changes

- The phone gets the app's own screens, adapted to a small touch screen, instead of the separate Sort page: **Sort, Library, Unrated, Duplicates, Add vinyl and Get music**. New features on these screens then reach both.
- Sort gains what was only on the Mac: track list with search, waveform, creating a genre, looking up the year and moving a track to the other library.
- Get music can send audio files from the phone to the incoming folder on the Mac. Lookups run on the Mac.
- Add vinyl works from the phone. Recording uses an audio input of the Mac and goes on when the phone is locked.
- **BREAKING** for access: a paired phone may change sorted tracks and vinyl drafts too, not only incoming tracks. Pairing stays as it is. A phone never overwrites or deletes a music file for good.
- Undo on the phone covers all its file changes, and survives closing the page.
- An action whose connection drops is looked up afterwards, so the phone can say what happened. It is never sent twice.
- Safer with two devices, also on the Mac: a duplicate is checked and resolved in one step, a vinyl draft changed elsewhere is not overwritten by an old copy, and a deleted draft goes to the trash.
- The question about a name conflict becomes a dialog with buttons instead of a typed letter.

Electronic and Commercial both work on every screen, with the same differences as on the Mac: years only in Electronic, duplicates by each library's rules.

**Out of scope:** on the phone: the Vinyls collection, printing stickers, writing to rekordbox, XML export, backup, Settings (folders, Discogs token, pairing), creating a missing incoming folder and overwriting a file. In general: HTTPS, access while the app is closed, offline use, a native iOS app, and changes made on the Mac appearing on the phone without it reading the list again.

## Capabilities

### New Capabilities
- `phone-app`: the screens on the phone, how they fit it, and what differs from the Mac on each

### Modified Capabilities
- `phone-access`: what a paired phone may read and change, undo, lost connections, and what the Mac shows of it
- `vinyl-intake`: drafts changed on two devices, and deleted drafts go to the trash
- `music-libraries`: resolving a duplicate is one step for all devices, and the dialog for a name conflict

## Impact

- `src-tauri/src/phone/`: one route for allowed commands, upload, audio of the whole library; the present list and change routes go away
- `src-tauri/src/`: `moves.rs`, `scan.rs`, `vinyl/drafts.rs`, `vinyl/snippets.rs`, `vinyl/recording.rs`, `waveform.rs`
- `src/`: every call to Tauri goes through one module with a version for the phone; `src/phone/` shrinks to start, pairing and that version; responsive styles for the shell and six screens
- `README.md`, `AGENTS.md` (map and threat model)
- No new dependency planned. Pairing, port and the address on the home screen stay, so paired phones keep working
- `master.db` is not touched
