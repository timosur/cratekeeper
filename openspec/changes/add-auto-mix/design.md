## Context

- `src/library/player.ts` plays the queue on one audio element and moves on at `ended`. This plan builds on the branch `fix/phone-library-playback` (in progress on 2026-12-25, not merged): the queue gets an element of its own on the phone too, apart from Sort's `phoneElement()`; Sort pauses the queue when it plays, and `usePlayer.ts` pauses Sort on the `play` event of `getPlayer().media`. `NowPlaying.tsx` reads progress from `player.media`, a fixed element.
- The app reads rekordbox's library only for vinyl stickers: `fill_from_rekordbox` in `vinyl/records.rs` opens `master.db` read-only (works while rekordbox runs) and matches rows to files by device and inode, because rekordbox may spell a path differently.
- Decided on 2026-12-24: BPM and key come only from rekordbox's analysis. The app doesn't analyse audio.
- Decided for this change: beatmatched, queue order kept, Mac and phone.

Verified in the pinned rbxport revision (`e69b807`):
- `djmdContent.AnalysisDataPath` names the `.DAT` file. `rbl_anlz::resolve(share_root, path)` turns it into a file and refuses `..`, absolute and drive paths. `LibraryLocation.share_root` is the root it needs.
- `Anlz::beat_grid()` returns each beat with `beat_number` (1–4 in the bar), `tempo_x100` and `time_ms`. `Anlz::grid_offset()` is a correction in ms that is **added** to every beat (rbxport's `src-tauri/src/grid.rs` does so).
- `rbl_db::fixture::set_analysis_path`, `point_at_audio` and `rbl_anlz`'s writer build test data without a real library.

Found by web search, not tried here:
- iOS ignores `volume` on audio elements ([Apple](https://developer.apple.com/library/safari/documentation/audiovideo/conceptual/using_html5_audio_video/Device-SpecificConsiderations/Device-SpecificConsiderations.html)). A `GainNode` is the known way around it.
- Web Audio has gone silent on a locked iPhone or in home-screen apps in several iOS versions ([261554](https://bugs.webkit.org/show_bug.cgi?id=261554), [276016](https://bugs.webkit.org/show_bug.cgi?id=276016), [198277](https://bugs.webkit.org/show_bug.cgi?id=198277)).
- Changing `playbackRate` while a track is heard can freeze it for 200–300 ms on iOS ([163433](https://bugs.webkit.org/show_bug.cgi?id=163433)).
- WebKit doesn't promise that two audio elements stay in sync ([301824](https://bugs.webkit.org/show_bug.cgi?id=301824)).

## Goals / Non-Goals

**Goals:**
- Blends that sound on the beat for tracks rekordbox has analysed, and a clean crossfade for all others.
- With auto mix off, not one step of today's playback changes, above all on a locked phone.
- The rules (when, how long, how fast) are plain functions with tests.

**Non-Goals:**
- Everything the proposal lists as out of scope.
- Beat accuracy better than the ear needs: 20 ms at the start of a blend is the limit.

## Decisions

### Try the audio first
Everything below rests on how WebKit's audio elements behave, so section 1 of the tasks tries it with a throwaway page, not committed, before the player is touched. On the Mac, in the Tauri window:
1. `volume`, `playbackRate` and `preservesPitch` work on `asset:` audio (unverified).
2. A second element, started silently 4 seconds early and nudged by its rate, gets within 20 ms of the first by `currentTime`, and stays there for 16 beats (unverified). `currentTime` has to be fine enough for that (unverified).
3. rekordbox's beat times fit what the element plays. MP3 encoder delay may shift them; a shift equal for both tracks cancels out, one that differs per file doesn't (unverified). Tried with MP3s from different encoders.
4. Timers run often enough to fade while the window is covered or minimised (unverified).

If 2 or 3 fails, the work stops and the user decides between plain crossfades only and another way of playing. Results are written into this file.

### `track_beats`: read the grid, never write
`src-tauri/src/beats.rs`:

`track_beats(path) -> Result<Option<Vec<Beat>>, String>` with `Beat { seconds: f64, bar: bool }`; `bar` marks `beat_number == 1`, `seconds` includes `grid_offset`.

- `Ok(None)`: the file isn't in rekordbox, has no analysis, or its analysis file is missing or damaged. The player crossfades without a word.
- `Err`: the library can't be opened. The text is fixed, "Auto mix can't read rekordbox's beat grids, so tracks are only crossfaded.", so it holds no path.
- It opens the library with `OpenMode::ReadOnly`, as the stickers do. It takes no file lock and can't be left half done; there is nothing to undo.
- Finding the row: the part of `fill_from_rekordbox` that opens the library and matches by device and inode moves into a shared helper used by both. `track_beats` first compares the path as spelled and checks inodes only if none is equal, so a large library isn't `stat`ed for every track.
- The analysis file is untrusted: `rbl_anlz::resolve` guards the path, and a grid with fewer than 32 beats, or whose times don't rise, counts as none.
- After a move in the app, rekordbox's row points at the old path until the next export. Such a track is crossfaded until then. README says so.
- The command function calls `rbl_db::detect()` and hands the location to an inner function, which the tests call with a fixture.

Alternative: the BPM tag alone. It gives a tempo but not where the beats are, so nothing could be lined up.

### The rules live in `src/library/autoMix.ts`
Pure functions, no audio:

`plan(playing, next) -> { kind: 'beats', from, entry, rate, seconds } | { kind: 'fade', from, seconds: 8 } | null`, where each side has its beats (or null), its length, and `playing` also the rate it is heard at.

- `null` when either track is under 60 seconds.
- The length is 16 beats, else 8, else a fade: the first for which both tracks have a steady stretch and the playing track has room. A fixed 32 beats was dropped: 15 seconds at 128 BPM, over 20 at 90, is too long when nothing says where an intro or outro ends. 16 is about as long as the plain crossfade.
- `from` is the last bar start in the playing track with that many beats of grid and audio after it. `entry` is the first bar start of the next track at 4 seconds or later: those 4 seconds are the silent run-up. Up to about 6 seconds of an intro aren't heard.
- Tempo comes from the beats of the blend, after `from` and after `entry`: `beats / elapsed time`, more exact than the rounded `tempo_x100`. A stretch is steady when none of its beats is more than 20 ms off an even grid.
- `rate = (playing tempo × playing rate) / next tempo`, allowed from 0.94 to 1.06. It is always measured from the next track's own tempo, so a long queue can't drift further than 6 % for any track.
- A fade needs 8 seconds left when it is planned. With less, for example after a seek, there is no blend (`null`). One that replaces a blend whose beats didn't line up takes 8 seconds or what is left.
- `gains(part)`: equal-power curve (`cos`, `sin`) for both kinds of blend.
- `nudge(error)`: the temporary rate that removes a time difference during the silent run-up.

The constants (16 and 8 beats, 8 s, 6 %, 60 s, 4 s, 20 ms) sit at the top of the file. They are not settings.

### The next track keeps the matched tempo
After a blend the incoming track stays at its matched rate until it ends.
- Why: going back means changing the rate of a track that is heard, which WebKit is reported to stutter on, and the next blend would start from another tempo again. A rate is therefore only ever set while a track is silent.
- Cost: a track can be heard up to 6 % off its own tempo for its whole length. Starting it by hand plays it at its own.
- Alternative: ease back over a few bars. Can be added if the trial shows rate changes to be clean and the user misses it.

### Two decks in `player.ts`
- The player gets a second element. `el` becomes "the current deck", and the two swap roles when a blend starts. `item()`, `loaded()`, recovery and the progress in the bar follow the current deck. `player.media` becomes a getter, and `NowPlaying` and Sort's `usePlayer.ts`, which both listen on it, subscribe again when the deck changes.
- Event handlers are bound to both elements and ignore the one that isn't current. `ended` of the outgoing deck during a blend changes nothing.
- Order of a blend: when a track starts, ask for its beats and those of the next. 30 seconds before `from`, load the next track on the idle deck. 4 seconds before, start it silent and nudge it into place. At `from`, if it is within 20 ms, set its final rate, advance the queue (`next`) and fade. If not, stop it, and use the plain crossfade.
- If the next track isn't loaded at that moment, or its deck reported an error, nothing is blended. The current track ends and `advance()` runs as today, including the skip messages and the recovery. Errors of the idle deck are never shown.
- Whenever the queue changes (shuffle, a new start, `known` without the next track), the idle deck is emptied and planned again. A next track that isn't in `known` isn't loaded.
- One function `endBlend()` stops the outgoing deck and sets the current one to full volume. Pause, next, previous, seek, turning auto mix off, `stop()` and another player's `play` all call it first.
- "Previous" counts its 3 seconds from the start of the blend, not from the element's `currentTime`, which begins at `entry`.
- The incoming deck's own `play` event must not make the player pause itself: the check that ignores its own element covers both decks.
- Fades step every 50 ms with `setInterval`, computed from the outgoing deck's `currentTime`, so a late timer jumps to the right level instead of lagging.
- The setting is stored as `player.autoMix` in `localStorage`, like `player.shuffle`.

`player.ts` already does a lot, so loading, run-up and fading go into `src/library/blend.ts`, made with the two elements and a clock, and tested with fakes as `player.test.ts` does.

Alternative: decode both tracks and schedule them in one `AudioContext`. Sample-accurate, but a 7-minute track takes about 150 MB in memory, and `AudioBufferSourceNode` can't change tempo without pitch.

### The bar
Follows the present `NowPlaying` bar: a fifth button "Auto mix" after "Shuffle", `ghost` with `aria-pressed`, green when on, reachable by Tab like the others. No new hotkey. Nothing in the bar shows loading or which kind of blend comes; the one failure worth telling (rekordbox can't be read) goes to the status bar, once per queue. Without a queue there is no bar, as today. On the phone the buttons wrap onto a second line if 375 px isn't enough.

### Phone: only after a trial on an iPhone
The user runs a throwaway page on a real iPhone, from the home screen and over plain HTTP, before the implementation starts (task 1.2), because `/implement-change` doesn't stop for questions. It answers (all unverified):
1. Two own elements through `createMediaElementSource` and a `GainNode` each: do they fade, and does `preservesPitch` hold?
2. Does one tap on "Auto mix" or a row unlock both elements and the context, so the second can start by itself later?
3. Does it play on, and blend, with the screen locked?
4. If not: when the page is hidden, can playback move to the queue's plain element at the same position without a noticeable gap, and does the next track follow?

What follows from it:
- **3 works**: blends run locked as well.
- **Only 4 works**: hidden, the plain element takes over and tracks follow one another as today; the first track change after unlocking goes back to the decks.
- **Neither works**: the phone requirement and section 5 are taken out of this change with `/opsx:update`, the phone shows no "Auto mix" button, and the user decides about a change of its own. Playback on a locked phone is worth more than the blend.

Fixed regardless of the result:
- Neither Sort's `phoneElement` nor the queue's plain element is ever connected to Web Audio. The connection can't be undone, and Sort and playback without auto mix depend on them. On the phone the decks are two further elements.
- Sort already calls the player's `pause()` when it plays; that ends a blend like any other pause.
- `track_beats` is listed in `phone/calls.rs` as a read, with the path going through `paths::file` for `Place::Incoming` and `Place::Genre`, like `track_cover`. The answer holds only numbers.
- Fading is the one difference between the devices: `volume` on the Mac, the gain on the phone, given to `blend.ts` as a function.

Alternative: the Mac renders the blend with `ffmpeg` and the phone plays one stream. That would work locked, but needs its own seeking, queue changes and cleanup. Only worth it if the trial fails and the user wants it.

## Risks / Trade-offs

- [Two elements can't be lined up well enough] → Tried first; the 20 ms check falls back to a crossfade per blend, so a miss is never heard as clashing beats.
- [rekordbox's grid is wrong for a track] → The blend sounds off, as it would on a deck. Fixing the grid in rekordbox fixes it here.
- [A track ends in silence or a long fade] → The blend then happens over quiet audio. Accepted; finding the end of the music would be audio analysis.
- [Auto mix on a locked iPhone goes silent] → The trial gates the phone section, and playback with auto mix off keeps its present path.
- [The phone loads two tracks at once over the VPN] → Only from 30 seconds before the blend; if it isn't there in time, the track plays out.
- [Opening `master.db` for every track costs time] → It runs in a background thread long before the result is needed; a late answer means a crossfade.

## Migration Plan

Nothing to migrate; auto mix is off until turned on. An older version ignores `player.autoMix`.

## Open Questions

- The results of both trials (tasks 1.1 and 1.2).
