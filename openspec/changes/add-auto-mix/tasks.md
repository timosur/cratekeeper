## 1. Try the audio first, before `/implement-change`

- [ ] 1.1 With a throwaway page in the Tauri window (not committed, audio copied to a temp folder), measure the four points of "Try the audio first" in design.md: volume, rate and pitch on `asset:` audio; how close a second element gets by nudging and whether it holds for 16 beats; whether beat times match the audio for MP3s from at least two encoders; how often timers fire with the window covered and minimised. Write the numbers into design.md and drop "(unverified)". If the second or third point fails, stop and ask the user.
- [ ] 1.2 Build the phone's trial page (not committed) for the four questions of "Phone: only after a trial on an iPhone" in design.md, and have the user run it on their iPhone. Write the answers and the resulting choice into design.md. If neither locked case works, take the phone requirement and section 5 out with `/opsx:update`.
- [ ] 1.3 Check that `fix/phone-library-playback` is merged and that design.md still fits `player.ts`.

## 2. Beats from rekordbox

- [ ] 2.1 Move opening the library read-only and matching rows to files by device and inode out of `fill_from_rekordbox` (`vinyl/records.rs`) into a helper both can use. The existing sticker tests still pass.
- [ ] 2.2 `src-tauri/src/beats.rs` with `track_beats`, registered in `lib.rs`; `rbl-anlz` as a direct dependency at the pinned revision. Tests with `rbl_db::fixture` and a written `.DAT`: beats with the grid offset added and bar starts marked; a file in `Genre/Year` and one in `Genre`; a path rekordbox spells with composed umlauts; not in rekordbox, no analysis, missing, damaged, too short and unsorted grid each give `None`; an `AnalysisDataPath` with `..` reads nothing; a missing library gives the fixed message without a path; `master.db` and the `.DAT` are byte-identical afterwards.

## 3. Rules and blending

- [ ] 3.1 `src/library/autoMix.ts`: `plan`, `gains`, `nudge`. Tests: 126 into 128 BPM gives the last bar start with 16 beats left, the first bar start from 4 s on and the rate; B heard at 126 into C at 130 gives a rate for 126; 126 into 140 is a fade; a grid steady for only 8 beats, and too little room for 16, give 8 beats; no grid and a grid unsteady within 8 beats are fades of 8 s; 2 s left gives no blend; a 40-second track gives no blend; 6 % is allowed and just above isn't.
- [ ] 3.2 `src/library/blend.ts`: load the next track, silent run-up, fade, `endBlend`, with the elements, clock and fader passed in. Tests with fakes: the volumes of both decks over a blend; a next track more than 20 ms off turns into the crossfade, shortened to what is left; one not loaded or failed leaves the current deck at full volume to its end; a late timer lands on the right volume; the rate is never changed while a deck is heard.

## 4. Auto mix on the Mac

- [ ] 4.1 Two decks in `player.ts` with `toggleAutoMix`, `player.autoMix` in `localStorage` and `media` as the current deck. All existing player tests pass unchanged with auto mix off. New tests: off, B starts after A's `ended` at rate 1; on while playing blends at the end of A; remembered after a new player is made; a shuffled queue keeps its order; the last track isn't faded and playback stops; a short track isn't blended.
- [ ] 4.2 Controls during a blend. Tests: current track, metadata and `playingPath` are B from its start; pause silences both and play continues B at full volume; next starts C; previous within 3 s of the blend starts A, later B; seek, turning auto mix off, another player and switching the library stop A; a track started by hand plays at rate 1.
- [ ] 4.3 Next track missing or changed. Tests: a trashed B lets A play out, gives "Skipped B.mp3: not in the library any more." and plays C; shuffle after B was loaded blends into C; B not loaded in time starts after A's end; the message "Auto mix can't read rekordbox's beat grids, so tracks are only crossfaded." comes once per queue, and none for a track without a grid.
- [ ] 4.4 "Auto mix" in `nowPlayingButtons.ts`, shown only on the Mac for now; `NowPlaying.tsx` and Sort's `usePlayer.ts` follow the current deck. Tests: the button's name, pressed state and click; the progress follows B from the start of a blend; a deck that starts after a blend still pauses Sort.
- [ ] 4.5 `README.md`: Auto mix in the queue player section: beatmatched when rekordbox has analysed both tracks and they are within 6 %, else an 8-second crossfade; the matched tempo stays until the track ends; tracks moved since the last export are crossfaded; nothing is written to rekordbox. `AGENTS.md`: the new files in the table. `npm run check` passes.

## 5. Auto mix on the phone

- [ ] 5.1 `track_beats` in `phone/calls.rs` as a read. Tests: a paired phone gets beats in both libraries; an unpaired one gets 401; a path outside is refused with "This track is not in the library."; an unreadable rekordbox library gives the fixed message without a folder or file name.
- [ ] 5.2 The phone's decks with a gain each, both unlocked by the tap; the queue's plain element and Sort's stay unconnected. Tests with fakes: a blend moves both gains; with auto mix off only the plain element is used; Sort starting its player stops both decks.
- [ ] 5.3 The locked screen as chosen in 1.2. Tests with a fake hidden page: playback goes on at the same position, and the next track plays after the current one.
- [ ] 5.4 Show the button on the phone, and let the bar's buttons wrap at 375 px with at least 44 px height. Test: the phone's bar offers five buttons. `README.md`: Auto mix on the phone and what happens with the screen locked. `npm run check` passes.

## 6. Manual checks

- [ ] 6.1 Manual: on the Mac, listen to a queue of ten analysed Electronic tracks with "Auto mix" on; the beats don't clash and no blend stutters, also with the window covered and minimised.
- [ ] 6.2 Manual: on the Mac, listen to a mixed Commercial queue with tracks that rekordbox hasn't analysed; the crossfades are smooth.
- [ ] 6.3 Manual: blend while rekordbox is open; rekordbox shows no change and no warning.
- [ ] 6.4 Manual: on the iPhone, listen at home and over the VPN, lock the phone before and during a blend, and use next and previous on the lock screen.
- [ ] 6.5 Manual: on the iPhone, look at the bar at 375 px in light and dark.
