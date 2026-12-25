# Design

## Context

See proposal.md for the motivation. The Rust commands are plain functions that take paths and return JSON, so a second caller can use them. Three things so far relied on the window being the only caller:

- Guards against overlapping changes (`movingAcross`, `resolving`, `undoing`, `ratingBusyRef`) are in React. The backend has none.
- `execute_move` trusts the earlier `plan_move`. If a file appears at the target in between, `fs::rename` replaces it.
- Library folders picked by the user are only in the window's `localStorage`.

Checked in source on 2026-12-25:

| Point | Result |
|---|---|
| Bundled web files from Rust | `app.asset_resolver().get(path)` (tauri 2.11.5) returns them; in dev mode it reads `dist/`, so `npm run build` must have run |
| Range requests, needed for jumping in audio | `ServeFile` in `tower-http` 0.6.11 answers 206 with `Content-Range` |
| Second page | Vite 8.2.1 has `build.rolldownOptions` for several inputs |
| `moves::delete_track` | Removes the file for good and uses the trash only when that fails. The UI doesn't call it, and the phone must not |

Not verified; manual check 7.0 tries these on the user's iPhone before merging:

- A home screen page on plain HTTP opens without the browser bar and keeps its cookie. (unverified)
- The home screen page may not share cookies with Safari, so pairing is done inside it. (unverified)
- Audio with range requests plays and jumps there, and goes on with the screen locked. (unverified)
- Phones on the UniFi VPN arrive with a private source address. (unverified)
- macOS doesn't slow the app down (App Nap) while its window is hidden. (unverified)

## Goals / Non-Goals

**Goals:** one implementation of every file change, used by both window and phone; nothing on the network can name an arbitrary path.

**Non-Goals:** a general remote API, or a phone version of the existing screens.

## Decisions

**A web page served by the app.** Decided by the user over a native app through SSH, and over a background service: the server runs inside the desktop app, so one in-process lock is enough.

**`axum` with `tower-http`'s `ServeFile`.** Tauri already runs on tokio, and `ServeFile` handles ranges. Writing HTTP and range handling by hand was rejected: it is the part that faces the network. Connections are accepted in a small loop on `hyper` instead of `axum::serve`, which has no timeouts: at most 32 connections, 30 s for a request head, and 10 s and 1 KB for the pairing request. Otherwise a stranger on the same network could use up the files the app may have open (256 for an app started from Finder). The code goes into `src-tauri/src/phone/`: `mod.rs` (commands, start and stop), `pairing.rs`, `api.rs`.

**One command, `phone_configure(enabled, electronic_root, commercial_root)`.** The window calls it at start and whenever the switch or a folder changes. It is safe to repeat. An empty root goes through `detect_library_root` as today. The roots stay in `localStorage`, so there is no second copy that could differ. Separate commands start pairing, unpair all and read the state.

**On by default.** Decided by the user. An unpaired device gets only the empty page and the pairing form, which is why pairing stays: the Mac may also be on a club's or hotel's network. macOS may ask about incoming connections at the first start. A failed start shows only in Settings.

**Fixed port 4710 on all IPv4 interfaces.** The home screen page is tied to its address, so the port must not change. The shown address is that of the interface with the default route. `README.md` recommends a fixed IP for the Mac in UniFi. Binding to one interface was rejected, because it breaks when Wi-Fi and cable are switched. Source addresses that are not private, link-local or loopback are refused, so an accidental port forward exposes nothing.

**Pairing by code, then a cookie.**
- The code has six random digits and lives in memory only. Five wrong entries end it, so guessing has a chance of 5 in a million per code.
- After that the phone gets a random 256-bit token as a cookie: `HttpOnly`, `SameSite=Strict`, 400 days, renewed when the list is read. A cookie is needed because an audio element can't send a header.
- The Mac stores only SHA-256 hashes of the tokens, in `phones.json` in the app's data folder. An unreadable file means no phone is paired.
- Changes are POST with a JSON body, which other websites can't send along with the cookie.
- Tokens and codes never go into logs or error messages.

**A small API over the existing functions.** All of it needs the cookie, except the page itself and pairing.

| Request | Does |
|---|---|
| `POST /api/pair` | Code for cookie |
| `GET /api/{library}` | Incoming tracks, genres, whether there is something to undo |
| `GET /api/{library}/audio?path=` | `ServeFile` |
| `POST /api/{library}/rate`, `/move`, `/trash`, `/undo` | The change |

Tracks are `TrackInfo` with `path` relative to the incoming folder and an empty `tags` list. One function turns such a path into a file: joined to the incoming folder, canonicalized, inside the canonical incoming folder, a regular file and a supported format. Every request that names a track goes through it. A genre must equal an entry of `discover_genres`.

**One lock around file changes.** A process-wide `Mutex<()>` in `moves.rs`. The commands `execute_move`, `undo_move`, `move_to_other_library`, `move_to_incoming`, `set_track_rating`, both exports, `vinyl_finish` and `vinyl_delete_record` take it and then call an inner function; the phone takes it once around check and move together. It is not reentrant, so inner functions never lock. A poisoned lock is used anyway: it guards no data. Refusing instead of waiting was rejected, because a rating on the Mac would then fail for no visible reason.

The commands that are not async yet run on the main thread, where waiting would freeze the window. They become `#[tauri::command(async)]`. The window can then be used during an export, so the export buttons are disabled while one runs.

**`execute_move` checks the target again.** Just before the rename, a file at the final target that the user didn't choose to overwrite is an error. Source and target being the same file stays allowed. This covers the window as well.

**Trash** uses `_BACKUP_ORGANIZE/_TRASH` with `unique_candidate`, through the same inner move.

**Undo in Rust, one stack per library for all phones**, in memory, 100 steps as on the Mac. The steps belong to the folder they were made in: the first change from a phone after another folder was chosen drops them, so an undo never writes into the old one. An entry is a move (from, to) or a rating (path, stars before). The phone only says "undo". A shared history with the Mac was rejected: ⌘Z would revert something done elsewhere. A step whose file is gone is dropped; one that fails for another reason stays.

**The Mac follows by event.** After each change Rust emits `phone-change` with `{ library, gone, arrived }`: `gone` is a path that left the incoming folder, `arrived` the `TrackInfo` of one that came back or was rated. If that library is open, `gone` is handled like in `moveToOtherLibrary` (`indexWithout`) and `arrived` by `showAdded`; both keep the selection. Library, Unrated and Duplicates are then loaded again. `refresh` is not used, because it selects the first track. A library that isn't open is read anyway when the user switches to it.

**When it stops halfway.** Renames are atomic, and a copy to another disk takes its final name only when it is complete. Quitting the app or losing the connection therefore leaves the original or the finished file, as today. After a restart the phone's undo history is gone; trashed files are still in the trash folder.

**Phone page.** `phone.html` with `src/phone/PhoneApp.tsx` and one CSS Module, using `theme.css`, `base.css`, `RatingStars` and `moveRequirements`. The bundle must not call Tauri. Light or dark follows the phone: `theme.css` needs `data-theme` set, as `ThemeButton` does for Auto. One column, from top to bottom:

- Electronic / Commercial switch and "12 to sort"
- title, artist, file name; the browser's own audio controls
- stars; in Electronic the year field, filled from the tag, with a number keypad
- all genres as buttons in two columns, in alphabetical order; this part scrolls
- fixed at the bottom, in reach of the thumb: Previous, Trash, Undo, Next

Buttons are at least 44 px high and are disabled while an action runs, so a double tap can't sort the next track too. Everything is a real button or field with a label, in tab order; there are no hotkeys. The audio element stays the same between tracks, because iOS lets only an element that the user has started play again by itself (unverified, part of 7.0).

- Loading: "Loading…" instead of the track. Empty: "Nothing to sort."
- Errors: a line above the bottom bar that stays until the next action. Not reachable: full page with "Try again".
- Not paired: a field for the code and "Pair", and the hint "Add this page to the home screen first, then pair there."

**Settings.** A "Phone" part in the existing settings card, built like "Backup folder": text and address on the left, "Turn on" / "Turn off" on the right; below it "Pair a phone", the code while valid, the number of paired phones and "Unpair all". Errors show in the same place.

## Risks / Trade-offs

- [Someone on the home network reads the plain HTTP traffic and takes the cookie] → They could sort and trash incoming tracks, but not delete files or reach others. "Unpair all" ends it. HTTPS would need a certificate installed on the phone; it can be added later.
- [The Mac sleeps] → The phone says so. The app doesn't keep the Mac awake.
- [Saving a rating rewrites the file while it plays] → The byte positions shift slightly; a manual check covers whether playback goes on.
- [A long copy to another disk blocks other changes] → They wait and then run. Lists and playback don't need the lock.
- [Add files doesn't take the lock] → They place files under a free name and check again just before, which leaves the very short gap that `copy_into_place` already notes.
- [Making the exports async lets the user click meanwhile] → File changes wait for the lock.
