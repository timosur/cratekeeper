# Cratekeeper

macOS app (Tauri 2: Rust in `src-tauri/`, React in `src/`) that sorts a DJ's music library, adds vinyl and writes to rekordbox. People run it on their only copy of their music. What it does: `README.md`; requirements per capability: `openspec/specs/`.

## Where things are

| Looking for | Read |
|---|---|
| App shell, status bar, global hotkeys | `src/App.tsx`, `src/shell/Topbar.tsx`, `src/shell/SideNav.tsx` |
| Sort screen and its hotkeys / Duplicates / Unrated / Settings | `src/screens/sort/SortPage.tsx` / `src/screens/DuplicatesPage.tsx` / `src/screens/UnratedPage.tsx` / `src/screens/SettingsPage.tsx` |
| Moving, deleting, rating, undo and export from the UI | `src/library/libraryActions.ts` |
| Opening a library folder / what was read from it / the player | `src/library/useLibraryRoot.ts` / `src/library/useLibraryData.ts` / `src/screens/sort/usePlayer.ts` |
| Get music screen / which playlist tracks the library has, with tests | `src/screens/music/MusicPage.tsx` / `match.ts` in the same folder |
| Loading a playlist and its Bandcamp lookups / shop search links, with tests | `src/screens/music/session.ts` / `shops.ts` |
| Rules without React or Tauri, with tests | `src/shared/tracks.ts` |
| Library screen / shared track row | `src/screens/LibraryPage.tsx` / `src/shared/TrackRow.tsx` |
| Vinyls / sticker printing | `src/screens/vinyl/VinylCollection.tsx` / `src/screens/vinyl/PrintStickers.tsx`, `src/screens/vinyl/sticker.ts` |
| Add vinyl / an open draft and its actions / draft rules, with tests | `src/screens/vinyl/VinylPage.tsx` / `DraftEditor.tsx`, `useDraft.ts` / `drafts.ts` in the same folder |
| Library folder, genres, incoming / what the screens list | `src-tauri/src/library.rs` / `src-tauri/src/scan.rs` |
| Moves, trash, undo / tags and ratings | `src-tauri/src/moves.rs` / `src-tauri/src/tags.rs` |
| Release years from MusicBrainz / waveform overview | `src-tauri/src/release_year.rs` / `src-tauri/src/waveform.rs` |
| rekordbox: what is exported / XML / `master.db` | `src-tauri/src/export/mod.rs` / `xml.rs` / `db.rs` in the same folder |
| Vinyl: Discogs, drafts and IDs, snippets, recording, finishing, records, stickers | one file each in `src-tauri/src/vinyl/` |
| Get music: the Spotify playlist / Bandcamp lookup / Add files | `src-tauri/src/intake/spotify.rs` / `bandcamp.rs` / `files.rs` in the same folder |
| NAS backup | `src-tauri/src/backup.rs` |
| Phone access: server, limits, commands and who gets in / pairing / a code for the shell / serving the page | `src-tauri/src/phone/mod.rs` / `pairing.rs` / `shell.rs` / `page.rs` in the same folder |
| Phone access: list and audio / rate, move, trash and the `phone-change` event / undo | `src-tauri/src/phone/api.rs` / `changes.rs` / `undo.rs` in the same folder |
| The phone's page / its screen / its state, with tests | `phone.html` / `src/phone/PhoneApp.tsx` / `src/phone/session.ts` |
| Phone card's state in the window / showing what a phone did | `src/library/phone.ts` / `showPhoneChange` in `src/library/libraryActions.ts` |
| The lock around moves, ratings, undo, exports and finishing or deleting a vinyl (not Add files or downloads) | `lock_files` in `src-tauri/src/moves.rs` |

Frontend folders: `src/shell/` is the frame around the screens, `src/screens/` has one file per screen, or a folder when a screen has parts of its own, `src/library/` is the open library's state and actions, `src/shared/` is what several screens use. Tests sit next to the file they test.

Styles: `src/styles/` holds the colours and themes (`theme.css`), plain elements and buttons (`base.css`) and classes several screens use (`shared.css`). Everything else is in a CSS Module next to its component, or in `sort.module.css` / `vinyl.module.css` when several parts of that screen use it. Global classes are kebab-case, module classes camelCase. The global files load first (`src/main.tsx`), so a module can override them; between two modules, don't rely on the order.

Backend: `src-tauri/src/lib.rs` only registers the commands; each module holds its commands, their request and result types, and its tests. Helpers for tests are in `test_support.rs`.

## Checks

- `npm run check` runs everything CI runs: build with type check, lint, frontend tests, rustfmt, clippy, Rust tests. Any warning fails. It must pass before a change is done.
- Fix a lint finding rather than suppressing it. A suppression that is really needed gives its reason in the comment. A function that hits the size limit is split, not exempted.
- Always run Rust tests with `RBXPORT_TEST=1` (`cd src-tauri && RBXPORT_TEST=1 cargo test <name>`). Without it they can write to the real rekordbox library.
- Snippet tests return early and still pass when `ffmpeg` is missing. Check `command -v ffmpeg` before you count them as run.
- Never point a test or a trial run at `~/Music` or the real `master.db`: use a temp folder and `rbl_db::fixture`.

## Rules

- **Music files are never lost.** Deleting means moving to `_BACKUP_ORGANIZE/_TRASH`. Overwriting a file needs the user's explicit choice. A failed or interrupted operation leaves the original in place.
- **`master.db`** is written only through `rbl-db`, never while rekordbox runs, and only after a backup. Leave playlists, cues and ratings the app doesn't own alone.
- Both libraries (Electronic: `Genre/Year`, Commercial: `Genre`) are considered in every change to scanning, moving, exporting or vinyl.
- Rust commands return `Result<_, String>` with a message the user can act on. No `unwrap`, `expect` or panic on input or I/O outside tests.
- A bug fix gets a regression test that fails without the fix. Tests are named after the behavior they assert.
- `README.md` is the user documentation: update it in the same change as the behavior. Describe only what is built.
- Prefer the simplest solution. No new dependency for a few lines of code.

## Threat model

Untrusted: requests from the network (phone access), Spotify, Bandcamp, Discogs and MusicBrainz responses, pasted URLs, audio files with their tags and file names, `draft.json` and other files in the library folder. Watch for paths built from them that leave the library root, arguments to `ffmpeg` that start with `-`, and unescaped values in the rekordbox XML. The Discogs token stays in the Keychain and out of logs and error messages. Trusted: folders the user picks in the app.

Network requests are let in from private addresses only and, apart from the page and pairing, only with a paired phone's cookie (`phone/mod.rs`). A path they name becomes a file only through `track_file` (`phone/api.rs`), a genre must be an existing one, and tokens and codes stay out of logs and error messages.

## Making a change

- New features, and anything that changes how files, tags or `master.db` are written: `/opsx:propose` → `/implement-change <name>` (runs on its own and opens the pull request) → try it in the app → merge.
- Small bug fix: branch, regression test, `/code-review`, pull request.
- Typo, styling, docs: commit directly.

Commit subjects: `<type>: <summary>` with `feat`, `fix`, `perf`, `docs`, `style`, `refactor`, `ci` or `chore`.
