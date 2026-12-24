# Design

## Context

One root is stored in the webview's `localStorage` (`libraryRoot`) and passed to every backend command. `genre_year_tracks` is the only walk over sorted tracks; duplicates, unrated, XML and database export all build on it and get `(genre, year, paths)`. `write_rekordbox_db` finds folders by name at the rekordbox top level, sets each playlist to exactly what is on disk, and drops tracks from a genre's Alltime Favs that are not in that genre on disk. Run unchanged on Commercial, whose folders include `House`, it would empty Electronic's House favourites. See proposal.md for motivation.

`App.tsx` keeps all state for one library in one component, and several loads (library, unrated, duplicates, waveform) finish asynchronously.

## Goals / Non-Goals

**Goals:**
- One code path for both layouts; Electronic behaves exactly as today.
- No state or late result of one library can show up in the other.

**Non-Goals:**
- A general library manager (any number, own names, own layouts).
- Detecting the layout from the folders.

## Decisions

- **Two fixed libraries with a fixed layout.** The frontend has a constant list: Electronic (years) and Commercial (flat). Requests that depend on the layout carry a `library` value, an enum in Rust, so an unknown value is rejected on deserialisation. Alternative: detect the layout from the folders. Rejected, because an empty or half-sorted library is ambiguous and a wrong guess files tracks in the wrong place.
- **The flat layout reuses the genre/year walk.** For Commercial, `genre_year_tracks` returns one group per non-empty genre folder with an empty year, walking the whole genre folder. Duplicates and Unrated then need no logic of their own; the UI leaves out an empty year.
- **`plan_move` leaves out the year folder for Commercial** and ignores a passed year. For Electronic the four-digit check stays in the backend, not only in the UI.
- **Exports map Commercial onto the existing two levels.** Groups become `("Commercial", genre, paths)`, so the folder is `Commercial` and the playlists are the genres. XML and database export keep their structure, and favourites come out as one playlist for all of Commercial, sorted first. Alternative: a third level (Commercial/Genre/All). Rejected as one more click on the CDJ for no gain.
- **Stale playlists by layout.** Electronic keeps its rule (year-named playlists without tracks on disk). Commercial deletes a playlist only if a genre folder of that name exists and is empty. A genre folder deleted in Finder leaves its playlist behind, because the app cannot tell it from a hand-made one.
- **Remount per library.** `App` becomes a small shell holding the active library, the current page and both undo stacks; today's component moves below it with `key={library}`. Switching unmounts it, which stops playback and drops late results without a check at each call. Undo stacks live in the shell, and an action that finishes after a switch still lands on its own library's stack. Alternative: reset each state by hand. Rejected, because one missed state shows a track from the wrong library.
- **Storage keys.** `libraryRoot` stays Electronic's key, so nothing has to migrate. New: `libraryRoot.commercial` and `activeLibrary`, which falls back to Electronic when missing or unknown.
- **Root errors the UI can act on.** `detect_library_root` returns the root plus a status: ready, no incoming folder, or folder missing. Its search of parent folders of the app stays Electronic only; Commercial knows just its default and a picked root. A separate command creates `00 New`, only when the root exists and has neither incoming folder name.
- **One backup folder per library.** `backup.rs` mirrors a root into `Cratekeeper Backup/Library` and moves everything that is not in the root to `Removed`. With a shared folder, backing up Commercial would clear out Electronic's backup. Electronic keeps `Cratekeeper Backup`; Commercial uses `Cratekeeper Backup Commercial` beside it. The folder follows from the `library` value in the backend. Backup progress lives in the shell, so it survives a switch.
- **Overlap check in the backend**, on canonical paths, before a picked root is stored. Nested roots would make one library's export treat the other's tracks as its own.

## Risks / Trade-offs

- [An export damages the other library's playlists] → tests export both libraries, each with a `House` and a 5-star track, into one fixture database in both orders and compare the other library's rows. The existing backup of `master.db` before each first write stays.
- [The user already has a top-level `Commercial` folder in rekordbox] → it is reused; hand-made playlists stay, but one named like a genre is set to that genre's tracks. The README says so.
- [Electronic has a genre named `Commercial`] → both libraries would share a folder, so that export is refused.
- [Commercial's 50 tracks may already be in the rekordbox collection] → import matches by path, so they are not added twice and keep their rating.
- [Commercial tracks without stars all appear in Unrated] → intended; it is the way to rate them.

- [The NAS backup is not committed yet and may still change] → task 2.4 starts only once it is on `main`; if it is dropped, so are that task and its requirement.

## Migration Plan

Nothing is moved on disk. The first switch to Commercial asks before creating `00 New`. Going back to an older version works: it reads `libraryRoot` and ignores the new keys. The `Commercial` folder in rekordbox can be deleted there, or `master.db` restored from Commercial's `_BACKUP_ORGANIZE/rekordbox-db`.
