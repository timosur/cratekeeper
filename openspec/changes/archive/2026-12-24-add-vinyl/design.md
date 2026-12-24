# Design

## Context

The backend is one Tauri command module (`src-tauri/src/lib.rs`): lofty for tags (incl. a POPM helper), reqwest blocking with retry for MusicBrainz, symphonia + rbl-analysis for the 3-band waveform. The frontend is a single `App.tsx` with wavesurfer.js for playback. Settings live in `localStorage`. See proposal.md for why.

## Goals / Non-Goals

**Goals:**
- One screen that takes a vinyl from Discogs to tagged MP3s in `00 New`.
- A draft format simple enough for the one-off vinyl-manager migration script to write.

**Non-Goals:**
- Importing from vinyl-manager inside the app.
- Bundling ffmpeg, Windows/Linux support, a vinyl database beyond drafts.
- Writing BPM or key; rekordbox analyses the snippets.

## Decisions

- **Draft storage: one folder per draft, `<root>/_VINYL/drafts/<id>/`** with `draft.json` (ID, Discogs release ID and URL, artist, title, label, catno, year, format, styles, cover URL, notes, tracks with position/artist/title/snippet file) and `<position>.mp3` per cut snippet. Plain files are easy for the migration script to write and need no database. The `_` prefix already keeps it out of the genre list. Alternative: app data dir — but drafts would then not travel with the library.
- **Next ID from file names, not tags.** Walk the library for `[VINYL dddddd-` in file names plus draft folder names; max + 1. Walking names is fast and the existing scan already walks the tree; reading tags of the whole library is not. A renamed file without the prefix is no longer counted; accepted.
- **Discogs via reqwest blocking**, same pattern and retry as MusicBrainz (Discogs answers 429 when rate-limited). Endpoints: `/database/search` and `/releases/{id}` (tracklist, images). Token sent as `Authorization: Discogs token=…`.
- **Token in the Keychain** through the `keyring` crate (v4: the default `v1` feature brings the macOS Keychain store; `Entry::new("cratekeeper", "discogs")`, `set_password`/`get_password`). Not `localStorage`: it is a credential.
- **ffmpeg as an external command**, found on `PATH` plus `/opt/homebrew/bin` and `/usr/local/bin` (a GUI app does not get the shell's `PATH`). Cut and encode: `ffmpeg -ss <start> -to <end> -i <src> -codec:a libmp3lame -b:a 320k`. The full source audio is only temporary; only the cut snippet is kept in the draft.
- **Recording with ffmpeg (`-f avfoundation -i ":<n>"`)** into a temp WAV, inputs listed with `-list_devices`. One recording path that does not depend on the webview's `getUserMedia` support. macOS attributes microphone access to the app, so `Info.plist` gets `NSMicrophoneUsageDescription`. Level meter from ffmpeg's `astats` output, streamed as events like the existing progress messages.
- **Cutting with wavesurfer's Regions plugin** on the loaded source; it ships inside the installed `wavesurfer.js`. The 3-band PWV6 view stays for library tracks.
- **Tags with lofty** (ID3v2.4): TIT2, TPE1, TALB, TPUB, TYER/TDRC, `TXXX:CATALOGNUMBER`, APIC (cover downloaded from Discogs), COMM. Written once at Finish into the incoming folder, after checking every target name is free, so a conflict writes nothing.
- **Vinyl prefix stripping** in one helper used by the year Find; regex `^\[VINYL [^\]]*\]\s*`.

## Risks / Trade-offs

- [Unsigned app: macOS may ask for microphone access again after each update] → noted in the README.
- [Discogs tracklists are sometimes missing artists per track] → fall back to the release artist; the draft is editable.
- [Two drafts started in parallel on two machines with the same library get the same ID] → single user, single machine; accepted.

## Migration Plan

Ships as a new screen; nothing existing changes except the year Find prefix stripping. After release, the one-off vinyl-manager script writes finished releases as MP3s and incomplete ones as drafts in the format above, then vinyl-manager is switched off.

## Open Questions

- Exact Discogs search parameters that rank catalog-number matches best; tune while building, no spec impact.
