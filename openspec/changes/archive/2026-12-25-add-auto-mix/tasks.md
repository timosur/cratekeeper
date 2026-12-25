## 1. Try the audio first

- [x] 1.1 Measure whether two tracks can be lined up. Result in design.md: not with audio elements, but with decoded tracks.
- [x] 1.2 In the Tauri dev window, `fetch` a track's `asset:` address and decode it (a temp copy, not the real library). Correct design.md if it needs more than that. May be folded into 4.1.

## 2. Beats from rekordbox

- [x] 2.1 Move opening the library read-only and matching rows to files by device and inode out of `fill_from_rekordbox` (`vinyl/records.rs`) into a helper both can use. The existing sticker tests still pass.
- [x] 2.2 `src-tauri/src/beats.rs` with `track_beats`, registered in `lib.rs`; `rbl-anlz` as a direct dependency at the pinned revision. Tests with `rbl_db::fixture` and a written `.DAT`: beats with the grid offset added and bar starts marked; a file in `Genre/Year` and one in `Genre`; a path rekordbox spells with composed umlauts; not in rekordbox, no analysis, missing, damaged, too short and unsorted grid each give `None`; an `AnalysisDataPath` with `..` reads nothing; a missing library gives the fixed message without a path; `master.db` and the `.DAT` are byte-identical afterwards.

## 3. Rules and blending

- [x] 3.1 `src/library/autoMix.ts`: `plan` and `gains`. Tests: 126 into 128 BPM gives the last bar start with 16 beats left, the first bar start of the next track and the rate; B heard at 126 into C at 130 gives a rate for 126; 126 into 140 is a fade; a grid steady for only 8 beats, and too little room for 16, give 8 beats; no grid and a grid unsteady within 8 beats are fades of 8 s; 2 s left gives no blend; a 40-second and a 70-minute track give no blend; 6 % is allowed and just above isn't.
- [x] 3.2 `src/library/deck.ts`: a decoded track with the part of an audio element's behavior the player uses, a scheduled start and a gain curve. Tests with a fake `AudioContext`: `currentTime` follows clock and rate; pause and play go on at the same place; seek; `ended` comes at the end but not after pause or seek; a decode that finishes after the track was replaced is dropped; the audio is let go of.
- [x] 3.3 `src/library/blend.ts`: load the next track, schedule, advance, end. Tests with fakes: both gain curves and the next track's start time, place and rate for a beatmatched blend and a fade; one not decoded in time or failed leaves the current track at full volume to its end; a pause, a seek and a changed queue cancel what was scheduled; a timer that comes once a second changes nothing about the schedule.

## 4. Auto mix in the player

- [x] 4.1 `player.ts` with `toggleAutoMix` and `player.autoMix` in `localStorage`. All existing player tests pass unchanged with auto mix off. New tests: off, B starts after A's `ended` on the element and no `AudioContext` is made; on while playing goes on at the same place and blends at the end of A; remembered after a new player is made; a shuffled queue keeps its order; the last track isn't faded and playback stops; a short and a very long track aren't blended.
- [x] 4.2 Controls during a blend. Tests: current track, metadata and `playingPath` are B from its start; pause silences both and play continues B at full volume; next starts C; previous within 3 s of the blend starts A, later B; seek, turning auto mix off, another player and switching the library stop A; a track started by hand plays at rate 1.
- [x] 4.3 Next track missing or changed. Tests: a trashed B lets A play out, gives "Skipped B.mp3: not in the library any more." and plays C; shuffle after B was decoded blends into C; B not decoded in time starts after A's end; B that can't be decoded plays on the element without a message; the message "Auto mix can't read rekordbox's beat grids, so tracks are only crossfaded." comes once per queue, and none for a track without a grid.
- [x] 4.4 "Auto mix" in `nowPlayingButtons.ts`, on the Mac only; `NowPlaying.tsx` and Sort's `usePlayer.ts` follow the current deck. Tests: the button's name, pressed state and click; no button on the phone, and `track_beats` refused for a phone; the progress follows B from the start of a blend; a deck that starts after a blend still pauses Sort.
- [x] 4.5 `README.md`: Auto mix in the queue player section: beatmatched when rekordbox has analysed both tracks and they are within 6 %, else an 8-second crossfade; tempo and pitch of a matched track stay changed until it ends; tracks under a minute or over 15 minutes, and tracks moved since the last export (crossfaded); memory; Mac only; nothing is written to rekordbox. `AGENTS.md`: the new files in the table. `npm run check` passes.

## 5. Manual checks

- [ ] 5.1 Manual: listen to a queue of ten analysed Electronic tracks with "Auto mix" on; the beats don't clash and no blend stutters, also with the window covered and minimised. Once in the built app too, not only in the dev window.
- [ ] 5.2 Manual: listen to a mixed Commercial queue with tracks that rekordbox hasn't analysed; the crossfades are smooth.
- [ ] 5.3 Manual: blend while rekordbox is open; rekordbox shows no change and no warning.
- [ ] 5.4 Manual: with "Auto mix" on, the Mac's media keys and Now Playing show and control the queue. If not, name it in README as a limit.
- [ ] 5.5 Manual: turn "Auto mix" on and off while a track plays; at most a short jump is heard. Look at the button in light and dark.
