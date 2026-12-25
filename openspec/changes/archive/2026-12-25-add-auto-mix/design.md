## Context

- `src/library/player.ts` plays the queue on one audio element and moves on at `ended`. This plan builds on the branch `fix/phone-library-playback` (in progress on 2026-12-25, not merged): the queue gets an element of its own on the phone too, apart from Sort's `phoneElement()`; Sort pauses the queue when it plays, and `usePlayer.ts` pauses Sort on the `play` event of `getPlayer().media`. `NowPlaying.tsx` reads progress from `player.media`, a fixed element.
- The app reads rekordbox's library only for vinyl stickers: `fill_from_rekordbox` in `vinyl/records.rs` opens `master.db` read-only (works while rekordbox runs) and matches rows to files by device and inode, because rekordbox may spell a path differently.
- Decided on 2026-12-24: BPM and key come only from rekordbox's analysis. The app doesn't analyse audio.
- Decided for this change: beatmatched, queue order kept. After the trial on 2026-12-25 the user chose decoded tracks whose pitch moves with the tempo, on the Mac only.

Verified in the pinned rbxport revision (`e69b807`):
- `djmdContent.AnalysisDataPath` names the `.DAT` file. `rbl_anlz::resolve(share_root, path)` turns it into a file and refuses `..`, absolute and drive paths. `LibraryLocation.share_root` is the root it needs.
- `Anlz::beat_grid()` returns each beat with `beat_number` (1–4 in the bar), `tempo_x100` and `time_ms`. `Anlz::grid_offset()` is a correction in ms that is **added** to every beat (rbxport's `src-tauri/src/grid.rs` does so).
- `rbl_db::fixture::set_analysis_path`, `point_at_audio` and `rbl_anlz`'s writer build test data without a real library.

## Goals / Non-Goals

**Goals:**
- Blends that sound on the beat for tracks rekordbox has analysed, and a clean crossfade for all others.
- With auto mix off, not one step of today's playback changes, above all on a locked phone.
- The rules (when, how long, how fast) are plain functions with tests.

**Non-Goals:**
- Everything the proposal lists as out of scope.

## Decisions

### Decoded tracks on one clock
The first plan played two audio elements and lined them up by `currentTime`. A trial ruled that out.

**Results, 2026-12-25 (macOS 27.2.1): two audio elements can't be lined up.** Measured with silent click tracks in a WKWebView window with a custom file scheme, standing in for the Tauri window, through Web Audio so that the output could be compared:
1. `volume`, `playbackRate` and `preservesPitch` can be set and read back.
2. Two elements hold their alignment to within 1 ms once they run. But each change of rate stalls a track for about 0.35 s, so nudging doesn't work, and seeking lands on the wrong spot: what is heard differs from what `currentTime` reports by -77 to +129 ms, changing from one seek to the next on the same track. A blend can pass the 20 ms check and still clash.
3. Click times are equal for MP3s with a Xing/LAME header (ffmpeg CBR and VBR, lame) and 13 ms later without one. rekordbox's grid is on the untrimmed MP3 timeline, 1105 samples later than a trimming decoder's (rbxport, `reference-playlist.md`).
4. In a covered or minimised window `setInterval` runs once a second; a timer in a worker runs about every 140 ms.

So the tracks are decoded: `decodeAudioData` and two `AudioBufferSourceNode`s in one `AudioContext`. Beats meet within 0.02 ms over 16 beats, a 7-minute MP3 decodes in 0.5 s and takes 161 MB, and gains can be scheduled ahead, so a hidden window doesn't matter. The pitch then moves with the tempo, at most about one semitone at 6 %. Tauri's asset protocol sends the `Access-Control-Allow-Origin` header this needs (tried in a Tauri dev window with a `localhost` page: fetch and decode work; the built app's `tauri://` page is untried, manual check 5.1).

The 25 ms between rekordbox's timeline and the decoded one is the same for both tracks of a blend and cancels out; an MP3 without a Xing header is 13 ms off, which is accepted. Library lists only MP3s.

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

- `null` when either track is under 60 seconds or over 15 minutes. An hour-long set would take over a gigabyte decoded.
- The length is 16 beats, else 8, else a fade: the first for which both tracks have a steady stretch and the playing track has room. A fixed 32 beats was dropped: 15 seconds at 128 BPM, over 20 at 90, is too long when nothing says where an intro or outro ends. 16 is about as long as the plain crossfade.
- `from` is the last bar start in the playing track with that many beats of grid and audio after it. `entry` is the first bar start of the next track.
- Tempo comes from the beats of the blend, after `from` and after `entry`: `beats / elapsed time`, more exact than the rounded `tempo_x100`. A stretch is steady when none of its beats is more than 20 ms off an even grid.
- `rate = (playing tempo × playing rate) / next tempo`, allowed from 0.94 to 1.06. It is always measured from the next track's own tempo, so a long queue can't drift further than 6 % for any track.
- A fade needs 8 seconds left when it is planned. With less, for example after a seek, there is no blend (`null`).
- `gains(part)`: equal-power curve (`cos`, `sin`) for both kinds of blend.

The constants (16 and 8 beats, 8 s, 6 %, 60 s, 15 min) sit at the top of the file. They are not settings.

### The next track keeps the matched tempo
After a blend the incoming track stays at its matched rate until it ends.
- Why: it is the simplest rule, and a DJ would do the same. The next blend starts from the tempo that is heard.
- Cost: a track can be heard up to 6 % off its own tempo for its whole length. Starting it by hand plays it at its own.
- Alternative: ease back over a few bars. The pitch would then audibly slide.

### A deck for decoded tracks, next to the element
- `src/library/deck.ts` plays one decoded track in an `AudioContext`: fetch the file from `fileUrl`, `decodeAudioData`, then an `AudioBufferSourceNode` through a `GainNode`. It offers what `player.ts` uses of an audio element (`currentTime`, `duration`, `paused`, `ended`, `play`, `pause`, the events `play`, `pause`, `playing`, `timeupdate`, `ended`), so the player's code for controls works on either. In addition it can start at a given context time, place and rate, and schedule a gain curve. A source node plays once, so play after pause and seek make a new one. `currentTime` comes from the context's clock and the rate.
- With auto mix off the player uses the `Audio` element exactly as today, and no `AudioContext` is made.
- With it on, each track is decoded and played on a deck. When it is too long or can't be fetched or decoded, it plays on the element as today, without a blend. So nothing that plays today stops playing, and skip messages and recovery stay with the element.
- Turned on while a track plays: the track is decoded in the background and moves from the element to a deck at the same place, which may be heard as a jump of about a tenth of a second. Turned off: the track stays on its deck until it ends, the next one uses the element.
- Decoding takes time (about 0.5 s for 7 minutes in the trial). Whatever the user does meanwhile wins: a result for a track that is no longer wanted is dropped. While a track started by hand is being decoded the bar already shows it as playing.
- Order of a blend: when a track starts, ask for its beats and those of the next. 30 seconds before the blend, decode the next track. 5 seconds before, schedule its start and both gain curves on the context's clock, so a throttled timer in a hidden window (once a second) can't disturb it. When the blend begins, the queue advances and the incoming deck becomes the current one.
- At most two tracks are kept decoded; a deck lets go of its audio when its track is over or replaced.
- If the next track isn't decoded by then, nothing is scheduled: the track ends and `advance()` runs as today.
- Whenever the queue changes (shuffle, a new start, `known` without the next track, pause, seek), what was scheduled is cancelled and planned again. A next track that isn't in `known` isn't loaded.
- One function ends a blend: it stops the outgoing deck and sets the current one to full volume. Pause, next, previous, seek, turning auto mix off, `stop()` and another player's `play` all call it first.
- "Previous" counts its 3 seconds from the start of the blend, not from the place in the track, which begins at `entry`.
- `player.media` is read by `NowPlaying` (progress) and Sort's `usePlayer.ts` (pauses Sort when the queue starts). Both have to follow the current deck, also after it changes.
- `QueueItem` gains the track's length, which `TrackInfo` already has.
- The setting is stored as `player.autoMix` in `localStorage`, like `player.shuffle`.

`player.ts` already does a lot, so planning, scheduling and ending a blend go into `src/library/blend.ts`, tested with a fake deck and clock as `player.test.ts` does with its fake element.

Media keys and the Mac's Now Playing may not follow audio that comes from an `AudioContext` instead of an element (unverified, manual check 5.4). The metadata and handlers are set either way, and `mediaSession.playbackState` as well. If the keys don't work, README names it as a limit of auto mix.

Alternatives: a time-stretching library would keep the pitch, but is a new dependency for at most a semitone. Decoding only the blend and playing the rest on elements brings back the unreliable handover.

### The bar
Follows the present `NowPlaying` bar: on the Mac (`onMac`) a fifth button "Auto mix" after "Shuffle", `ghost` with `aria-pressed`, green when on, reachable by Tab like the others. No new hotkey. Nothing in the bar shows loading or which kind of blend comes; the one failure worth telling (rekordbox can't be read) goes to the status bar, once per queue. Without a queue there is no bar, as today.

### The phone stays as it is
No button, no `AudioContext`, and `track_beats` isn't in `phone/calls.rs`, so a phone asking for it is refused like any unknown call. Two decoded tracks take about 320 MB, and Web Audio has gone silent on locked iPhones in several iOS versions ([261554](https://bugs.webkit.org/show_bug.cgi?id=261554), [276016](https://bugs.webkit.org/show_bug.cgi?id=276016), [198277](https://bugs.webkit.org/show_bug.cgi?id=198277)). It needs a trial on a real iPhone and a change of its own.

## Risks / Trade-offs

- [Two decoded tracks take about 320 MB, at the 15-minute limit about 700 MB] → Decoded only 30 seconds before the blend, released right after; nothing with auto mix off.
- [The pitch of a matched track is up to a semitone off] → Accepted by the user; most blends need 1 to 3 %.
- [rekordbox's grid is wrong for a track] → The blend sounds off, as it would on a deck. Fixing the grid in rekordbox fixes it here.
- [A track ends in silence or a long fade] → The blend then happens over quiet audio. Accepted; finding the end of the music would be audio analysis.
- [Opening `master.db` for every track costs time] → It runs in a background thread long before the result is needed; a late answer means a crossfade.

## Migration Plan

Nothing to migrate; auto mix is off until turned on. An older version ignores `player.autoMix`.
