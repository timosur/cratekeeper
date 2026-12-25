## Why

Every beatmatched blend lasts 16 beats, whether a track has a one-minute outro or none. The user wants longer blends where the music leaves room for them, and wants to see what auto mix is going to do.

## What Changes

- **Blend length from the music**: when rekordbox's phrase analysis marks the playing track's outro and the next one's intro, the blend is as long as the shorter of the two: 64, 32 or 16 beats. It starts in step with the outro's phrases.
- **Blend length from the track length** when that isn't known for both tracks: 32 beats if that is at most 8 % of the shorter track, else 16. Never 64, because it is a guess.
- As before, 8 beats when 16 don't fit, and the 8-second crossfade when the tracks can't be beatmatched.
- **The coming blend is shown** in the now-playing bar while auto mix is on: marked on the waveform, with a line naming the next track, the kind and length of the blend, the tempo, and the time until it starts.

**Electronic and Commercial** behave the same. Commercial tracks are shorter and often have no outro, so they mostly stay at 16 beats or crossfade.

**Out of scope**: both waveforms side by side during a blend (needs a finer waveform), starting the next track after its intro, longer crossfades for tracks that can't be beatmatched, settings for the length, own analysis of intros and outros, and the phone, which has no auto mix.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `library-player`: the length and start of a beatmatched blend; a new requirement for showing the coming blend.

## Impact

- `src-tauri/src/beats.rs`: `track_beats` also reads the phrases from the `.EXT` file next to the `.DAT` and answers where the intro ends and the outro starts. Read-only, as before.
- `src/library/autoMix.ts`, `blend.ts`, `output.ts`, `player.ts`: length rule, and the coming blend in the player's state.
- `src/shell/NowPlaying.tsx` with its styles, `nowPlayingButtons.ts`; `README.md`. No new dependency.
