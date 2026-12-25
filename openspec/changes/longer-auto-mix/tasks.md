## 1. Phrases from rekordbox

- [x] 1.1 `track_beats` answers `{ beats, intro_end, outro }` from the `.EXT` beside the `.DAT`. Tests: intro and outro found by their beats; phrases without intro or outro give 0 and an empty outro at the end; no `.EXT`, a damaged one, an outro outside the grid or off the bar give null and the beats stay; library, `.DAT` and `.EXT` are byte-identical afterwards.

## 2. Blend length

- [x] 2.1 `plan` with 64, 32, 16 and 8 beats and the start in step with the outro. Tests: every scenario of "Beatmatched blend" in the spec delta; 32 beats just below and above 8 % of the shorter track; a known short outro limits the guess; a seek into a long blend gives the next shorter one. `blend.ts` passes the phrases on.

## 3. Showing the coming blend

- [x] 3.1 `blend.preview()` and `upcoming` in the player's state. Tests: on the beat, crossfade, no blend with each reason, during a blend, after shuffle, last track, auto mix off, a recording over 15 minutes; listeners aren't called on every time update.
- [x] 3.2 The line's text in `nowPlayingButtons.ts` with a test per text in the spec; mark and line in `NowPlaying.tsx`.
- [x] 3.3 `README.md`: blend length, phrase analysis in rekordbox, mark and line. `npm run check` passes.

## 4. Manual checks

- [ ] 4.1 Manual: listen to analysed tracks with long outros and intros; a blend of 32 or 64 beats lands on the outro and sounds right.
- [ ] 4.2 Manual: look at the mark and the line in light and dark, at 960 px width, and with a long track name.
