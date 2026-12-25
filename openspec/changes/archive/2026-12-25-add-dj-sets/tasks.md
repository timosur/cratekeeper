# Tasks

`add-auto-mix` is being built on another branch and changes `player.ts`, `queue.ts` and `NowPlaying.tsx` too: keep the changes there small. Use temp folders for every test and trial, never `~/Music`.

## 1. Sets are not tracks

- [x] 1.1 `SETS_DIR` in `library.rs` and in `SKIP_TOP_LEVEL`; `library_mp3s` leaves it out. Rust tests with a filed set and one directly in `01 Sets`: no genre and not in the lists of Sort, Library, Unrated and Duplicates; creating "01 sets" is refused in both libraries with the message; `export_groups`, the XML and the database export (`rbl_db::fixture`) hold neither set nor folder; a Get music match can't come from it because the Library list hasn't it.
- [x] 1.2 Test in `backup.rs`: a set is in the backup at the same path.
- [x] 1.3 Split `write_mp3_rating` into `rewrite_id3(path, change)` and its caller, and stream the audio instead of holding the file in memory. All existing rating tests pass unchanged; new test: the audio after the tag is byte-identical and a failed write leaves the original. Measure time and memory of a rating on a generated 500 MB MP3 in a release build and note them in design.md.
- [x] 1.4 `README.md`: `01 Sets` under "Library layout" as a reserved folder. `npm run check` passes.

## 2. Backend for sets

- [x] 2.1 `sets.rs` with `list_sets`, registered in `lib.rs`. Tests: filed only directly in a four-digit folder; date, track list and other details read back; a WAV is listed; missing `01 Sets` gives an empty list and creates nothing; an unreadable folder is an error; hidden and partial files are left out.
- [x] 2.2 `add_sets` on top of `add_file`. Tests: folder is made; copy identical and original unchanged; taken name numbered; a file inside the library is reported as present; a non-MP3 fails with a reason while the others are added; a failed copy leaves no file; the copy keeps the modification time, which the suggested date depends on.
- [x] 2.3 `save_set`. Tests: filed at the right path with all frames written, and stars, cover, unknown frames and audio bytes unchanged; date change moves to the other year; details only keeps the path; `/` and `:` become "-"; `.MP3` becomes `.mp3`; a change of case only is allowed.
- [x] 2.4 `save_set` refusals, each leaving every file byte-identical: name taken; empty name; impossible date; name over 200 bytes; track list over 100,000 characters; path outside `01 Sets`, also through `..`; WAV; file gone; file growing while it is saved.
- [x] 2.5 Test for stopping halfway: the year folder can't be written, so the move fails; the set is whole at its old place with the new tags and the message says so; saving again after the cause is gone files it.
- [x] 2.6 `AGENTS.md`: `sets.rs` in the table. `npm run check` passes.

## 3. Sets screen: list, add, file

- [x] 3.1 `suggest.ts` with tests for every scenario of "Suggested date and name", `.` and `_` as separators, a four-digit year at the end, and tags winning over the name.
- [x] 3.2 Rules for the list in `setViews.ts` with tests: years newest first, sets within a year newest first, "To file" apart; the filter finds name, event, style, who played, date and track list; the texts for empty, no match and Commercial; which actions a WAV and a phone get; earlier values for the form.
- [x] 3.3 `useLibraryData` loads the sets in Electronic; a failure keeps the list read before and says "Reading the sets failed: <reason>". Tests as for the existing loads.
- [x] 3.4 `SetsPage.tsx` with "To file" and year cards; `Page`, `SideNav` (icon, badge), `⌘8`, status summary, and "Switch to Electronic" in Commercial.
- [x] 3.5 Actions `addSets` and `saveSet` in `libraryActions.ts`. Tests: messages for added, present and failed files; an undo step only when the path changed; `⌘Z` moves the file back and the sets are read again; "Source file no longer exists." reads the list again; a second save while one runs is ignored.
- [x] 3.6 Rate and delete through `rateLibraryTrack` and `deleteLibraryTrack`. Tests: previous stars come from the sets; undo of both; the sets are read again.
- [x] 3.7 `README.md`: a section "DJ sets" with adding, filing, the suggested date, what is stored in which tag, other formats, undo; `⌘8` under Hotkeys. `AGENTS.md`: `src/screens/sets/`. `npm run check` passes.

## 4. Listen

- [x] 4.1 `startAt` on `QueueItem`, applied once in `player.ts`. Tests with the fake element: starts there; "Previous" starts at 0:00; lost audio still comes back at the position it had; a queue without it plays as before; `known` is library plus sets, so a set isn't skipped.
- [x] 4.2 `positions.ts` and its listener next to the bar. Tests: written while a set plays and on pause, not for tracks; removed in the last 30 seconds and at the end; kept after a new player is made; moved when a save changes the path; damaged storage counts as empty.
- [x] 4.3 "Play" starts a queue of one at the remembered position, with "Continues at 42:10" in the row. Test: nothing follows a set, also with shuffle on.
- [x] 4.4 Measure `track_waveform` in a release build with a generated 4-hour MP3 and note it in design.md. Over 10 seconds, ask the user about a cache before going on.
- [x] 4.6 Remember the overview of long recordings, as in design.md "Waveforms of long sets". Tests with a cache folder in a temp directory: computed once, then read; still valid after new tags and a new name; other audio of the same length computes anew; a damaged entry and a folder that can't be written compute as before; a short track writes nothing; two requests at once compute once.
- [x] 4.5 `README.md`: playing and continuing. `npm run check` passes.

## 5. Track lists

- [x] 5.1 `trackList.ts` with tests for every scenario of "Track list", `m:ss` and `h:mm:ss`, a line without a time, " - " inside a title, blank lines, CRLF, the playing line, and a time past the end.
- [x] 5.2 The index in `match.ts` also gives the path. Existing tests pass unchanged; new test: a set line gives folder and path of a sorted track, and an incoming track doesn't count.
- [x] 5.3 The lines under a row with match, jump and playing line; the text area in the form. Tests for the click: seeks when the set is loaded, else starts it at that time.
- [x] 5.4 "Save as playlist" with a new function in `playlists.ts`. Tests: order; a track played twice is kept once; "Saved 2 of 3 tracks as playlist …"; an existing name changes nothing; disabled without a match.
- [x] 5.5 `README.md`: format of the track list, matches, "Save as playlist". `npm run check` passes.

## 6. SD card and phone

- [x] 6.0 `trackList.ts` also splits artist and title at ` – ` and ` — `. Tests for both, and for a hyphen without spaces in a name.
- [x] 6.1 Sets among the choices of `CardSync`. Tests: `genreOptions` lists "01 Sets" with its years; in `card.rs`, `01 Sets/2024` copies only that year, `01 Sets` also the ones to file; unpicking removes them from the card only.
- [x] 6.2 `Place::Set`, `list_sets` in `calls.rs`, audio, waveform, cover, rating and its undo. Tests with a running phone: each works in Electronic; the same path in Commercial, `..` and a link out of `01 Sets` are refused with the message; trash, sort, back to sorting, `save_set` and `add_sets` are refused and nothing changes; a range request gives only that range; no real folder in any answer.
- [x] 6.3 "Sets" in the phone's "More", without the Mac's actions and with "File sets on the Mac."; `showPhoneChange` reads the sets again. Tests for both.
- [x] 6.4 `README.md`: SD card and "On the phone"; `AGENTS.md`: the threat model names `01 Sets` as a folder a phone reaches. `npm run check` passes.

## 7. Manual checks

- [ ] 7.1 Manual: with a copy of the user's sets in a temp library, file both, check the suggestions, and look at the tags in Finder or Music. Also add a file without a date in its name and a WAV: the form says "Date taken from the file. Check it.", and the WAV has the note about converting and only "Play" and "Delete". While a large recording is copied, the button says "Adding…" and can't be clicked, also after leaving the screen and coming back.
- [ ] 7.2 Manual: play a set of over an hour, jump by waveform and track list, quit, start again and continue; then with auto mix on.
- [ ] 7.3 Manual: the same on a real iPhone, with the screen locked for ten minutes.
- [ ] 7.4 Manual: sync one year to a real SD card and play a set on the MP3 player.
- [ ] 7.5 Manual: look at the Sets screen at 960 px, in light and dark, and at 375 px on the phone; file a set by keyboard only. In Commercial, "Switch to Electronic" opens the sets. The phone shows sets to file by file name and has no "Add sets…", "Save as playlist", "Edit" or "Delete".
- [ ] 7.6 Manual: export to rekordbox and check that no folder "01 Sets" appears.
