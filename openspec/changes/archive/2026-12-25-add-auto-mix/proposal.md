## Why

The library player stops one track and starts the next, with a gap between them. The user wants to listen to a list the way a DJ would play it: each track blended into the next, on the beat.

## What Changes

- **Auto mix button** in the now-playing bar, next to "Shuffle". The choice is remembered across restarts. Off, the player works exactly as today.
- **Beatmatched blend**: when rekordbox has analysed both tracks, the next track is brought to the playing track's tempo (at most 6 % off its own; the pitch moves with it, like on a turntable, by at most about a semitone), its bars are lined up with the playing track's, and the two blend over 16 beats (about 7.5 seconds at 128 BPM) at the end of the playing track, or over 8 beats where 16 don't fit.
- **Plain crossfade** of 8 seconds when that isn't possible: no beat grid, tempos too far apart, or an unsteady tempo.
- **Queue order stays**: auto mix changes only how one track passes into the next, never which one comes next.
- **Beat grids are only read from rekordbox**, also while it runs. Nothing is written to `master.db`, to its analysis files or to a music file, and the app doesn't analyse audio itself.
- **Mac only**: the phone keeps playing track after track as today, without the button. Two decoded tracks take about 320 MB, and iPhones have a history of silencing this kind of audio when the screen is locked, so the phone needs a trial and a change of its own.

**Electronic and Commercial** behave the same: the blend depends only on the two tracks. Plain crossfades will be more common in Commercial, where tempos vary more from track to track and within a track.

**Out of scope**: auto mix on the phone, keeping the pitch while the tempo changes, blending tracks longer than 15 minutes, choosing or ordering tracks by BPM or key, own beat or key detection, EQ or bass swaps, loops, aligning to phrases, matching half and double tempo, finding or skipping silence at a track's end, loudness matching, settings for blend length or tempo range, recording or exporting a mix, and the players on Sort, Unrated, Duplicates and Get music.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `library-player`: new requirements for auto mix, its beatmatched blend, the plain crossfade and the controls during a blend; the now-playing bar on the Mac gets the button "Auto mix".

## Impact

- **Frontend**: `src/library/player.ts` (plays decoded tracks while auto mix is on), new `src/library/autoMix.ts` for the rules and `src/library/deck.ts` for playing a decoded track, `src/shell/NowPlaying.tsx`, `nowPlayingButtons.ts`.
- **Backend**: a new read-only command `track_beats` in `src-tauri/src/beats.rs`; the lookup of a file in rekordbox's library, now inside `vinyl/records.rs`, is shared with it. The phone can't call it.
- **Dependencies**: `rbl-anlz` becomes a direct dependency. It is part of the pinned rbxport revision and already in `Cargo.lock` through `rbl-db`.
- **Docs**: `README.md`, `AGENTS.md` (table of files).
