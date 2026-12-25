## Context

- `plan` in `autoMix.ts` tries 16, then 8 beats, then a fade. `blend.ts` calls it on every time update, so the coming blend is known from the start of a track; nothing shows it.
- rekordbox keeps phrases in the `PSSI` section of the `.EXT` file beside the `.DAT`. Verified in the pinned rbxport revision: `Anlz::song_structure()` returns them with labels such as `INTRO 1`, `OUTRO`, and `Phrase.beat`, 1-based, "matching the `PQTZ` grid"; `rbl_anlz::sibling(dat, "EXT")` gives the path. A damaged section reads as none.
- How many of the user's tracks have phrase analysis isn't known. The length rule covers those without.

## Goals / Non-Goals

**Goals:** longer blends where intro and outro allow it, never a shorter one than today; the user sees the coming blend.

**Non-Goals:** what the proposal lists as out of scope.

## Decisions

### `track_beats` answers a grid with its phrases
`{ beats, intro_end, outro }`: indexes into `beats`. `intro_end` is where the first phrase that isn't an intro starts, `outro` the start and end of the closing run of outro phrases. The end comes from `end_beat`, because audio, and with it the grid, can go on after the last phrase; it is read as the last beat of the phrase (unverified whether rekordbox means the beat after it, which would only make the outro one beat longer).
- No phrases at all: both `null`, the length rule applies.
- Phrases but no intro: `intro_end` is 0. No outro: `outro` starts and ends at the number of beats. An intro or outro of 0 beats keeps the blend at 16: rekordbox has looked and found none, so guessing longer would run over the music.
- The file is untrusted: an index outside the grid, or an outro that doesn't start on a bar, makes that side `null`.

### The length rule
`plan` tries 64, 32, 16 and 8 beats and takes the first that is allowed and fits (steady grids, room left, tempo within 6 %, as today).
- 16 and 8 are always allowed.
- 64 and 32 may not be longer than an outro or intro that is known.
- If not both are known, 64 isn't allowed and 32 only when it is heard for at most 8 % of the shorter track: at 128 BPM from 3:08 on, at 90 BPM from 4:27 on.

The start is the last bar that leaves room, as today. With an outro at least as long as the blend it also has to be a multiple of 16 beats (8 for the short blend) after the outro's start, so phrases meet phrases, and the blend is over by the outro's end. That leaves less than 16 beats of the outro unheard.

Alternative: always start at the outro's first beat. It would cut off up to a minute of a long outro.

### Showing it
- `plan`'s result gets the number of beats and both tempos. `blend.preview()` works out when asked, from the deck, the grids and a scheduled blend, the coming plan, that a blend is running, or why there is none; it is null while the grids are still being read, so the line doesn't jump. The player keeps it in its state as `upcoming` and updates the state only when it changes.
- `NowPlaying` marks the blend on the waveform: a tinted area from its start over its length, green on the beat, amber for a crossfade. It is behind no control and passes clicks on to the waveform.
- One line under the bar's row, only while auto mix is on, so the bar's height doesn't change from track to track:
  - `Next: Lux - Odyssee · on the beat, 32 beats · 128 BPM played at 126 · in 1:12`
  - `Next: Lux - Odyssee · crossfade, 8 s · in 1:12`
  - `Next: Lux - Odyssee · no blend, a track is under a minute` / `… over 15 minutes` / `… not enough of this track left` / `… the next track couldn't be loaded in time`
  - `Blending into this track` during a blend; empty for the last track and while the grids are being read.
- The text is made by a function in `nowPlayingButtons.ts`, tested without React. The time is updated with the waveform's played part.

## Risks / Trade-offs

- [rekordbox's phrases are wrong for a track] → The blend is longer or shorter than ideal, still on the beat. Correcting the phrases in rekordbox corrects it.
- [Two basslines overlap for up to 30 seconds] → Only where both an outro and an intro of that length are marked. EQ stays out of scope.
- [A 32-beat guess runs over vocals] → Capped at 32 beats and 8 % of the track.

## Migration Plan

Nothing to migrate.
