# Cratekeeper

macOS app (Tauri 2: Rust in `src-tauri/`, React in `src/`) that sorts a DJ's music library, adds vinyl and writes to rekordbox. People run it on their only copy of their music. What it does: `README.md` in short, `docs/guide.md` in detail; requirements per capability: `openspec/specs/`.

## Where things are

| Looking for | Read |
|---|---|
| App shell, status bar, global hotkeys | `src/App.tsx`, `src/shell/Topbar.tsx`, `src/shell/SideNav.tsx` |
| Sort screen and its hotkeys / Duplicates / Unrated / Settings | `src/screens/sort/SortPage.tsx` / `src/screens/DuplicatesPage.tsx` / `src/screens/UnratedPage.tsx` / `src/screens/SettingsPage.tsx` |
| Moving, deleting, rating, undo and export from the UI | `src/library/libraryActions.ts` |
| The dialog for a taken name | `src/library/conflict.ts`, `ConflictDialog.ts` in the same folder |
| Opening a library folder / what was read from it / the player | `src/library/useLibraryRoot.ts` / `src/library/useLibraryData.ts` / `src/screens/sort/usePlayer.ts` |
| Get music screen / which playlist tracks the library has, with tests | `src/screens/music/MusicPage.tsx` / `match.ts` in the same folder |
| Loading a playlist and its Bandcamp and Discogs lookups / shop links and price texts, with tests | `src/screens/music/session.ts` / `shops.ts` |
| Rules without React or Tauri, with tests | `src/shared/tracks.ts` |
| Library screen / its parts: views, genre cards, rows, playlists view, keys / shared track row | `src/screens/LibraryPage.tsx` / `src/screens/library/` / `src/shared/TrackRow.tsx` |
| Queue player and the now-playing bar, with tests | `src/library/player.ts`, `queue.ts` / `src/shell/NowPlaying.tsx`, `nowPlayingButtons.ts` (with tests; also the line about the coming blend) in the same folder |
| Playlists: `playlists.json` / their rules and saving, with tests | `src-tauri/src/playlists.rs` / `src/library/playlists.ts` |
| Sync to SD card: backend / what its dialog says and decides, with tests / the dialog | `src-tauri/src/card.rs` / `src/screens/library/cardPlan.ts` / `CardSync.tsx` in the same folder |
| Covers: reading one from an MP3 / the cache and loading | `track_cover` in `src-tauri/src/tags.rs` / `src/shared/covers.ts`, `CoverCell.tsx` |
| Sets screen / its rows, form and track list lines / what it lists and offers, suggested date and name, the track list, playing from where a set stopped, with tests | `src/screens/sets/SetsPage.tsx` / `SetRow.tsx`, `SetForm.tsx`, `TrackLines.tsx` / `setViews.ts`, `suggest.ts`, `trackList.ts`, `positions.ts` in the same folder |
| Where sets were stopped, remembered on the device, and which paths the player knows, with tests | `src/library/sets.ts` |
| Vinyls / sticker printing | `src/screens/vinyl/VinylCollection.tsx` / `src/screens/vinyl/PrintStickers.tsx`, `src/screens/vinyl/sticker.ts` |
| Add vinyl / an open draft and its actions / draft rules, with tests | `src/screens/vinyl/VinylPage.tsx` / `DraftEditor.tsx`, `useDraft.ts`, saving in `draftSaver.ts` / `drafts.ts` in the same folder |
| Add vinyl with a second device: recordings found running, drafts read again, the cutting audio on a phone, with tests / the Record panel's two versions | `src/screens/vinyl/remote.ts` / `useRecording.ts` |
| Library folder, genres, incoming / what the screens list | `src-tauri/src/library.rs` / `src-tauri/src/scan.rs` |
| Moves, trash, sorting, resolving a duplicate, undo / tags and ratings | `src-tauri/src/moves.rs` / `src-tauri/src/tags.rs` |
| DJ sets: listing `01 Sets`, adding recordings, filing one by date | `src-tauri/src/sets.rs` |
| Release years from MusicBrainz / waveform overview | `src-tauri/src/release_year.rs` / `src-tauri/src/waveform.rs` |
| Auto mix: rekordbox's beat grid, intro and outro of a track / finding a file's row in rekordbox's library (also for stickers) | `src-tauri/src/beats.rs` |
| Auto mix: when, how long and how fast to blend / a decoded track that plays like an audio element / loading, scheduling and ending a blend / whether the queue plays on the element or on the decks, with tests (the player's in `player.test.ts`) | `src/library/autoMix.ts` / `deck.ts` / `blend.ts` / `output.ts` in the same folder (`fakeAudio.ts`: their tests' AudioContext) |
| rekordbox: what is exported / XML / `master.db` | `src-tauri/src/export/mod.rs` / `xml.rs` / `db.rs` in the same folder |
| Vinyl: Discogs, drafts and IDs, snippets, recording, finishing, records, stickers | one file each in `src-tauri/src/vinyl/` |
| Get music: the Spotify playlist / Bandcamp lookup / vinyl offers on Discogs / Add files | `src-tauri/src/intake/spotify.rs` / `bandcamp.rs` / `vinyl_offers.rs` / `files.rs` in the same folder |
| The page at cratekeeper.eu in German and English: hand-written, no build step; its sorter demo and links, with tests / image and the choice of language / pictures made by `npm run tour` | `site/public/de/`, `site/public/en/`, `site/sorter.test.js`, `site/pages.test.js` / `site/Dockerfile`, `site/nginx.conf`, `.github/workflows/site.yml` / `scripts/tour.ts` |
| NAS backup | `src-tauri/src/backup.rs` |
| Phone access: server, limits, commands and who gets in / pairing / a code for the shell / serving the page | `src-tauri/src/phone/mod.rs` / `pairing.rs` / `shell.rs` / `page.rs` in the same folder |
| Phone access: what a phone may ask for / each call runs once, and its result | `src-tauri/src/phone/calls.rs` / `results.rs` in the same folder |
| Phone access: the made-up folders, from a phone's path to a file / opening a library, audio | `src-tauri/src/phone/paths.rs` / `api.rs` in the same folder |
| Phone access: the file lock and the `phone-change` and `phone-drafts` events / undo | `src-tauri/src/phone/changes.rs` / `undo.rs` in the same folder |
| Phone access: a file sent by a phone, and what a quit left of one | `src-tauri/src/phone/upload.rs` |
| Phone access: vinyl drafts, their audio and recordings | `src-tauri/src/phone/vinyl.rs` |
| The phone's page / pairing and the cover while the Mac is away / its calls to the Mac, with tests / its file picker and upload | `phone.html` / `src/phone/PhoneApp.tsx` / `src/phone/backend.ts` / `src/phone/files.ts` |
| How the screens reach the app: the one module / the window's version, the only Tauri imports | `src/shared/backend.ts` / `src/shared/tauriBackend.ts` |
| Sort on the phone: list and tags behind buttons, the thumb's bar / one file action at a time | `src/screens/sort/PhoneSort.tsx` / `oneAtATime.ts` in the same folder |
| The Sort screen's audio on the phone / what it does when the audio fails, with tests | `src/screens/sort/usePhoneAudio.ts`, `phoneElement.ts` / `audioRecovery.ts` in the same folder |
| The tour in the README: its steps / the made-up library / taking the pictures, the GIF and the web page's pictures | `src/tour/main.tsx` / `src/tour/demo.ts` / `scripts/tour.ts`, `scripts/tour.swift` |
| Releasing a version | `scripts/release.sh` |
| Phone card's state in the window / showing what a phone did | `src/library/phone.ts` / `showPhoneChange` in `src/library/libraryActions.ts` |
| The lock around moves, ratings, undo, exports and finishing or deleting a vinyl; Add files and a phone's files take it only to pick a free name and rename (`add_copy`) | `lock_files` in `src-tauri/src/moves.rs`; changes to a draft take `lock_drafts` in `src-tauri/src/vinyl/drafts.rs`, after it |

The screens run in the window and in a phone's browser: they reach the app only through `src/shared/backend.ts`, and `onMac` there hides what only the Mac has. A phone's layout is under `@media (max-width: 700px), (pointer: coarse)`, so it holds on a phone held sideways too; the Mac's window is at least 960 px wide and has a fine pointer. What only a phone renders needs no breakpoint.

Frontend folders: `src/shell/` is the frame around the screens, `src/screens/` has one file per screen, or a folder when a screen has parts of its own, `src/library/` is the open library's state and actions, `src/shared/` is what several screens use. Tests sit next to the file they test.

Styles: `src/styles/` holds the colours and themes (`theme.css`), plain elements and buttons (`base.css`) and classes several screens use (`shared.css`). Everything else is in a CSS Module next to its component, or in `sort.module.css` / `vinyl.module.css` when several parts of that screen use it. Global classes are kebab-case, module classes camelCase. The global files load first (`src/main.tsx`), so a module can override them; between two modules, don't rely on the order.

Backend: `src-tauri/src/lib.rs` only registers the commands; each module holds its commands, their request and result types, and its tests. Helpers for tests are in `test_support.rs`.

## Checks

- `npm run check` runs everything CI runs: build with type check, lint, frontend tests, rustfmt, clippy, Rust tests. Any warning fails. It must pass before a change is done.
- Fix a lint finding rather than suppressing it. A suppression that is really needed gives its reason in the comment. A function that hits the size limit is split, not exempted.
- Always run Rust tests with `RBXPORT_TEST=1` (`cd src-tauri && RBXPORT_TEST=1 cargo test <name>`). Without it they can write to the real rekordbox library.
- Snippet tests return early and still pass when `ffmpeg` is missing. Check `command -v ffmpeg` before you count them as run.
- In `npm run tauri:dev` the phone's page comes from `dist/`: run `npm run build` first, and again after changing it.
- `npm run tour` makes the README's `docs/tour.gif` and the pictures in `site/public/` again, from the app's screens with a made-up library. It needs `ffmpeg` and Apple's command line tools. `npm run release <version>` on a pushed `main` runs it too, then pushes `main` and the tag, which has GitHub build the app.
- Never point a test or a trial run at `~/Music` or the real `master.db`: use a temp folder and `rbl_db::fixture`.

## Rules

- **Music files are never lost.** Deleting means moving to `_BACKUP_ORGANIZE/_TRASH`. Overwriting a file needs the user's explicit choice. A failed or interrupted operation leaves the original in place.
- **`master.db`** is written only through `rbl-db`, never while rekordbox runs, and only after a backup. Leave playlists, cues and ratings the app doesn't own alone.
- Both libraries (Electronic: `Genre/Year`, Commercial: `Genre`) are considered in every change to scanning, moving, exporting or vinyl.
- Rust commands return `Result<_, String>` with a message the user can act on. No `unwrap`, `expect` or panic on input or I/O outside tests.
- A bug fix gets a regression test that fails without the fix. Tests are named after the behavior they assert.
- `docs/guide.md` is the user documentation: update it in the same change as the behavior. Describe only what is built, and only what a user has to know to use it or to avoid losing something; edge cases and exact messages belong in `openspec/specs/`. `README.md` stays short: what the app is, installing, starting. Details never go there.
- The page in `site/` only claims what the app does, and loads nothing from other servers. A change to it goes into both languages; one to what is stored about visitors goes into `privacy.html` too.
- A screen that calls a new command on opening, or a new screen: add it to the tour (`src/tour/`) and run `npm run tour`.
- Prefer the simplest solution. No new dependency for a few lines of code.

## Threat model

Untrusted: requests from the network (phone access), Spotify, Bandcamp, Discogs and MusicBrainz responses, pasted URLs, audio files with their tags and file names, `draft.json` and other files in the library folder. Watch for paths built from them that leave the library root, arguments to `ffmpeg` that start with `-`, and unescaped values in the rekordbox XML. The Discogs token stays in the Keychain and out of logs and error messages. Trusted: folders the user picks in the app.

Network requests are let in from private addresses only and, apart from the page and pairing, only with a paired phone's cookie (`phone/mod.rs`). A phone reaches only the calls listed in `phone/calls.rs`, never the window's commands, and none of them overwrites or deletes a music file for good. It knows the libraries as `/electronic` and `/commercial`: a path it names becomes a file only through `paths::file` (`phone/paths.rs`), which names the folders it accepts (in Electronic also `01 Sets`, only to play and rate: a link must not lead out of it), a target is never taken from it, a genre must be an existing one, of a draft only the tracks and texts are taken (`phone/vinyl.rs`: its cover address is downloaded at "Finish"), a phone's recording ends after 60 minutes, and real folders, tokens and codes stay out of answers, logs and error messages. A file a phone sends (`phone/upload.rs`) is taken only with a paired cookie and `Content-Type: application/octet-stream`, under a plain audio file name, up to 1 GB of received bytes, into a new folder in the temp directory that only this user can open; `add_file` copies it to a free name in the incoming folder.

## Making a change

- New features, and anything that changes how files, tags or `master.db` are written: `/opsx:propose` → `/implement-change <name>` (runs on its own and opens the pull request) → try it in the app → merge.
- Small bug fix: branch, regression test, `/code-review`, pull request.
- Typo, styling, docs: commit directly.

Commit subjects: `<type>: <summary>` with `feat`, `fix`, `perf`, `docs`, `style`, `refactor`, `ci` or `chore`.
