# Proposal

## Why

Vinyl records live in a separate app (vinyl-manager) and never show up next to digital tracks in rekordbox or on the CDJ. A short MP3 snippet per vinyl track, tagged with the record's ID, lets vinyls be sorted into Genre/Year like any other track and found on the shelf from the CDJ. This replaces vinyl-manager, which will be switched off.

## What Changes

- New **Add vinyl** screen: look up a release on Discogs, pick the right one, and get a draft with its tracklist (A1, A2, B1…) and the next free record ID (`000123`).
- **Drafts**: a release stays a draft until every track has a snippet. Drafts are kept in the library under `_VINYL/` and survive restarts.
- **Snippets** per track: The snippet is **recorded** from an audio input. The user cuts the snippet by hand on the waveform.
- **Finish** writes one tagged MP3 per track into `00 New`, named `[VINYL 000123-A1] Artist - Title.mp3` with the title tag `[VINYL 000123-A1] Title`, then deletes the draft. From there the existing sort flow takes over.
- Year **Find** (MusicBrainz) ignores the `[VINYL …]` prefix in the title.
- New requirements: a Discogs personal token (stored in the macOS Keychain) and `ffmpeg` installed with Homebrew. The screen says what is missing.
- Not in the app: importing from vinyl-manager. That is a one-off script outside the product which writes MP3s and drafts in the formats defined here.

## Capabilities

### New Capabilities

- `vinyl-intake`: adding a vinyl release from Discogs, record IDs, drafts, and the tagged MP3s a finished release becomes.
- `vinyl-snippets`: getting the audio for one vinyl track (recording) and cutting it.

### Modified Capabilities

None (no specs exist yet). The year lookup change is specified under `vinyl-intake`.

## Impact

- `src-tauri/src/lib.rs` (or a new `vinyl.rs` module next to it): Discogs client, drafts, ID allocation, ffmpeg calls, MP3 tagging with lofty, Keychain access.
- `src/App.tsx` plus a new Add vinyl view; the waveform player gets a selection for cutting.
- New Rust dependency for the Keychain (`keyring` or `security-framework`); `wavesurfer.js` regions plugin (already part of the installed package).
- `src-tauri/Info.plist`: microphone usage description for recording.
- Library: new `_VINYL/` folder in the root (skipped as a genre because it starts with `_`).
- README: Add vinyl section, Homebrew prerequisites, Discogs token.
