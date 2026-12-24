# Design

## Context

See proposal.md for the motivation. `find_duplicates` (`src-tauri/src/scan.rs`) walks the sorted folders, groups by lower-case file name and reads tags only for the matches. It is a synchronous command, so it blocks the window. The frontend runs it on opening and rescanning, and after moves, deletes and ratings.

Measured on the user's Electronic library on 2026-12-24:

- Reading the tags of all 1,986 media files below the root with `lofty` in a release build took 2.5 s the first time and 0.2 s the second (scratch program with `lofty` 0.22.4; the app pins 0.21.1).
- Of 71 sorted pairs that match by tags and length, 69 have identical audio streams. The other two are another format or encoding of the same title. All differ by less than 0.1 s.
- Three more tracks share artist and title but differ by 3 s or more.
- 7 pairs are in one folder.

The rekordbox export relocates a track only to a file of the same name (`src-tauri/src/export/db.rs`). A row whose file is gone is otherwise removed, cues included.

## Goals / Non-Goals

**Goals:** find these pairs without a slower or blocked app, and without a new way to trash the wrong file.

**Non-Goals:** a tag cache or index, and fuzzy matching.

## Decisions

**Match in Rust, in `find_duplicates`.** The frontend already holds the tags from `library_mp3s`, but only for MP3s, and one of the pairs found is an M4A.

**Read artist, title and length of every sorted file on each check, without a cache.** 0.2 s after the first read doesn't justify a cache that can go stale. Use `track_info_from_path` and keep its results for the output, so no file is read twice. The command becomes `#[tauri::command(async)]` like `find_unrated`.

**Key: trimmed, lower-case artist and title.** A file with an empty artist or title, or without a length above 0, is matched by name only. Stripping prefixes from file names was rejected: every store has its own pattern, and the tags are already equal.

**Two seconds, measured from the shortest copy.** Within a key, sort by length; a file joins the current group while it is at most 2 s longer than that group's first file, otherwise it starts a new one. Comparing with the previous file instead could chain 0 s, 2 s and 4 s together.

**Name groups and tag groups stay separate.** Merging overlapping groups would show files together that don't match each other, and Keep trashes all others. A group whose files are all in another group is dropped. Groups are ordered by the path of their first copy and copies by path, so the pager doesn't jump between checks.

**Check again before trashing.** `keepDuplicate` first calls `loadDuplicates` and continues only if a group with exactly the same paths is still there. This covers files changed in Finder, an outdated list and overlapping groups with the existing command. A module variable lets only one resolve run at a time, until its final check is done; a ref would reset when the user switches libraries. Meanwhile a further click is ignored, and deleting on Library and undo are refused, because they could trash or move the kept copy.

**Latest check wins.** Checks can now overlap, so `loadDuplicates` counts its loads as `loadUnrated` does, and an older answer doesn't replace a newer list. It still returns its own answer to the caller. `duplicates` starts as not checked, following `unratedChecked`; a failed first check is a state of its own.

**Screen.** `DuplicatesPage` keeps its layout: card, pager, one `TrackRow` per copy, Keep button and "Move to…". The file name goes under genre and year in the row's info, shortened with an ellipsis and in full as its `title`. The cue sentence goes into the text above the card. The button still reads "Keep <genre>"; its `title` and `aria-label` become "Keep <folder>/<file name>". The text above the card says "N tracks are in the library more than once", as "in more than one folder" is no longer true. Keyboard use is unchanged. The status summary doesn't report zero duplicates before the first check is done.

**Stopped halfway.** Each copy is one move to the trash with its own undo step, as today. If one fails, the kept file is untouched, the copies trashed before it can be restored with `⌘Z`, and the list is read again.

## Risks / Trade-offs

- [Cues are on the copy that gets trashed] → The screen says so before the user chooses, and `⌘Z` before the next export restores the file under its old path. Transferring cues would mean writing them to `master.db`, which is a change of its own.
- [Different masters with the same tags and nearly the same length are grouped] → Nothing happens without the user's choice; both can be played, and format-related facts such as bitrate are shown.
- [An unwanted match can't be hidden and stays in the counter] → Accepted; none of the 71 pairs looked like one. Add "not duplicates" if it comes up.
- [The first check on a slow or network disk takes longer] → It runs in the background and the screen says that it is checking.
- [Keep takes about 0.2 s longer] → Accepted for the check before trashing.
