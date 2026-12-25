# Design

## Context

See proposal.md for the motivation. What shapes the approach:

- The screens call Tauri directly in 21 files: `invoke`, `listen`, `convertFileSrc`, `open`, `openUrl`. A browser has none of these.
- The window's commands take absolute paths and trust them. `execute_move` moves any file anywhere, which must never be reachable from the network.
- Guards against overlapping changes (`resolving`) and the undo stack live in the window's JavaScript. A second device doesn't see them.
- iOS drops connections when the phone is locked, and may throw the page away.

Checked in the code on 2026-12-25:

| Point | Result |
|---|---|
| `vinyl_save_draft` | Writes the whole draft and deletes snippets it doesn't name. An old copy saved from a second device would delete new snippets |
| `keepDuplicate` | Checks and trashes in separate calls. Two devices keeping different copies could trash all of them |
| `vinyl_finish` | Downloads the draft's `cover_url`, so a phone must not be able to set it |
| `create_genre` | Joins the name to the root unchecked, so `../x` leaves it |
| `vinyl_delete_draft` | Removes the folder for good, recordings included |
| `track_waveform` | 1200 columns in 3 bands, without the duration |
| wavesurfer.js 7.12.11 | Takes `media` and `peaks`; puts a `<style>` into a shadow root, which the page's present policy (`style-src 'self'`) blocks; the regions plugin uses pointer events |

Tried by task 1.1 on 2026-12-25, because the approach depends on them:

- With `peaks` given, wavesurfer plays without loading the whole file: its source fetches only when it has no peaks, and in headless Chromium two 48 MB files were asked for in ranges, read in part, the second one started by itself on the kept `media` element and seeking asked for the range there. Without `peaks` both were fetched whole. The peaks must not be an empty array (`[[0]]` works). So the fallback is not needed. That iOS starts the next track by itself on a kept element is left to manual check 8.0 (unverified on iOS).
- Discogs covers come from `https://i.discogs.com`: the images of API answers for releases 1 and 249504 as recorded by the Internet Archive (the API now refuses requests without a token) name no other host.
- The file picker of a home screen page on iOS offers MP3, WAV and FLAC files from Files, and a 1 GB upload doesn't fill the phone's memory. (unverified: only an iPhone can show it, manual check 8.0 covers it)
- `window.open` from a home screen page opens Safari or the shop's app and keeps the page. (unverified: only an iPhone can show it, manual check 8.0 covers it)

## Goals / Non-Goals

**Goals:** one set of screens and one implementation of every file change; the network reaches a short list of actions, not the window's commands; a lost connection never leaves doubt that could make the user do something twice.

**Non-Goals:** a public API, live updates from the Mac to the phone, several users with different rights.

## Decisions

**One module between screens and backend.** `src/shared/backend.ts` offers `call`, `fileUrl`, `openLink`, `pickAudio` and `on`. The window's version uses Tauri, the phone's `fetch`. `src/main.tsx` and `src/phone/main.tsx` each install theirs before rendering. A lint rule forbids `@tauri-apps` imports elsewhere, and a check on the build fails if the phone's files contain Tauri code. A flag `onMac` hides what only the Mac has. Separate phone screens were rejected by the user.

**A list of allowed calls, not a tunnel to all commands.** `POST /api/call` takes `{ id, command, args }`. `phone/calls.rs` matches the command name against its own list and parses the arguments into types of its own. Anything else is refused. The routes for list, rate, move, trash and undo are removed; audio, upload and pairing stay separate.

| Screen | Calls |
|---|---|
| All | open library, scan, sorted tracks, unrated, duplicates, waveform, undo |
| Sort | rate, sort into genre, trash, create genre, find year, to the other library |
| Library, Unrated, Duplicates | rate, trash, back to sorting, resolve duplicate |
| Get music | playlist, Bandcamp |
| Add vinyl | tools, has token, Discogs search, create/list/save/delete draft, cut, finish, inputs, record start/stop/state |

**Made-up roots.** For the phone the libraries are at `/electronic` and `/commercial`. Answers are translated into such paths, requests back. The screens keep working with paths as they do now, and the real folders stay private. One function, the successor of `track_file`, turns a path into a file. It needs: a known library, only normal components, a first folder that is the incoming folder, an existing genre or `_VINYL/drafts/<id>`, a regular file that is no link itself, and a supported format. Genre folders that are links stay allowed, as in the scans. Each call also says which of these places it accepts: sorting only takes incoming tracks, for example. A target is never taken from the phone.

**Calls by intent, used by both.** `sort_track`, `trash_track` and `resolve_duplicate` replace the window's pairs of `plan_move` and `execute_move`. Each checks and changes under `lock_files`.

- `sort_track` answers "conflict" when the name is taken, and is called again with the user's choice. A phone's "overwrite" is refused.
- `resolve_duplicate` runs the duplicate check itself under the lock, compares the group, trashes the others and moves the kept copy. If a copy can't be moved, it stops and returns the moves already done, so undo covers them.
- `create_genre` refuses names with `/`, names that start with `.` or `_`, and the incoming folder's name.

**Every call has an ID made by the phone.** The server keeps running and finished calls in memory by ID, bound to the paired phone. A second request with a known ID never runs the action again; it waits for or returns the result. A call that takes longer than 2 s answers 202, and the phone asks for the result every 2 s; when it wakes up it does so at once. That way iOS timeouts and a locked phone don't matter. Unknown ID after a lost connection means "not known", because the app may have been restarted. Results stay for 10 minutes, at most 100; at most 16 calls run at once, more are refused with "Too much at once. Try again in a moment." An open connection for pushing results was rejected: it breaks on every lock of the phone and needs the same lookup anyway.

**Undo stays in Rust for the phone.** Every changing call adds its steps to the present history per library, now with the original path anywhere in the library. The phone's Undo button sends "undo" and no path. The window keeps its own stack. `LibraryContext` gets `canUndo` and `undo` instead of the stack itself, so the screens don't know the difference.

**Upload.** `POST /api/{library}/upload?name=` with the file as the body, one request per file. It is written to the Mac's temp folder and then goes through the present `add_file`, which copies it under a hidden name and renames it once complete. The name must be a plain file name with a supported extension. A cut connection, more than 1 GB or less than the announced length removes the temp file; what a crash leaves there is removed at the next start. Two uploads at once at most. Writing directly into the incoming folder was rejected, because it would need a second way to finish a file safely.

**Drafts have a revision.** `draft.json` gets a number, 0 if absent, and `created`, the time a draft was created in milliseconds, 0 if absent: an ID can be used again after a draft was deleted, so saving, cutting, finishing and deleting must name both ID and `created`. A cut also sends the track's position as this device last saved it and is refused if that track is now another one. Saving needs the number the editor loaded and raises it; otherwise it is refused with the message in the spec. Cutting loads the draft anew as today, raises the number and returns it, and the editor queues its own saves behind a running cut, so one device never conflicts with itself. Load, check and save run under one lock for drafts. From a phone, only the track list and the text fields are taken; ID, Discogs data and `cover_url` come from the stored draft.

**Deleting a draft moves its folder** to `_BACKUP_ORGANIZE/_TRASH/draft-<id>` with a free number, on the Mac too. Finishing still removes the draft, because its audio is then in the MP3s. The ID rules stay: they look at file names `[VINYL …`, which draft files don't have.

**Recording belongs to the Mac.** `vinyl_record_state` returns whether, for which draft and track, since when and the last level. The phone asks twice a second while the panel is open and doesn't stop the recording when it closes. `ffmpeg` gets `-t 3600` for a recording started by a phone; "Stop" afterwards returns the file as usual. Finish is refused while any recording for that draft, the Mac's included, is running or has ended and is not yet stopped; Delete only while one runs, and an ended recording's audio goes to the trash with the draft. Audio in the draft's folder that no snippet was cut from goes to the trash when the draft is finished. A phone's recording in a folder the Mac no longer uses is ended the next time a phone asks for recordings; its audio stays.

**Audio on the phone.** Sort keeps one `<audio>` element for all tracks and hands it to wavesurfer with `peaks` of one silent value, so tracks are streamed in ranges; the 3-band waveform comes from the Mac. For cutting, the waveform call also returns the duration, and the same columns are given as `peaks`. If 1.1 shows that wavesurfer can't do this, the phone draws the canvas alone and seeks on the element, as `TrackRow` already does.

**Page policy.** `style-src` gets `'unsafe-inline'` for wavesurfer's shadow root; scripts stay limited to the app's own files. `img-src` gets `https://i.discogs.com`. External links open with `noopener` and `noreferrer`.

**The Mac follows.** `phone-change` keeps `gone` and `arrived` for the incoming folder and gets `sorted: true` when something in the genre folders changed; the window then reads Library, Unrated, Duplicates and genres again. A new event `phone-drafts` makes Add vinyl read its list again; an open editor is left alone, and the revision protects it.

**Layout.** One condition, `(max-width: 700px), (pointer: coarse)`, so a phone held sideways gets the same layout, in the CSS Modules of the shell and the six screens; the window is at least 960 px wide (`tauri.conf.json`) and has a fine pointer, so the Mac's look doesn't change.

- Top: library switch and "Undo". The present status text is a line above the bottom bar, and toasts sit above that.
- Bottom bar (`SideNav`): Sort, Library, Unrated, More, with the counts. "More" opens a sheet with Duplicates, Add vinyl and Get music. It follows `SideNav`'s buttons and `aria-current`; Escape and a tap outside close the sheet, and focus returns to "More".
- Sort keeps the order of the present phone page: title and artist, waveform with play, stars, year, genres in two columns; fixed above the bar: Previous, Trash, Next. "To Commercial", "Create genre", the tags and the list open from buttons.
- Lists (Library, Unrated, Duplicates, playlist, draft tracks): the row becomes two lines, text above and actions below. Library keeps its present paging.
- Panels (Record, Cut) take the full width under their track.
- Dialog for a name conflict: a `<dialog>` with the buttons from the spec; Escape is "Cancel". The Mac uses the same one.
- Loading, empty and error states are the screens' own. "Can't reach Cratekeeper" covers the page as today, with "Try again"; what was typed stays.

The hotkeys of the Mac stay on the Mac.

**When it stops halfway.** File moves and copies keep their present guarantees. A duplicate resolved halfway has at least the kept copy in place, and the rest is listed again. A cut or a finished vinyl runs to its end without the phone. If the app quits, calls and undo steps are gone; trashed files and drafts are in the trash folder.

## Risks / Trade-offs

- [A stolen cookie on the unencrypted home network now reaches the whole library] → Decided by the user. Nothing can be overwritten or deleted for good, but tracks can be moved, trashed and rated. "Unpair all" ends it; `README.md` says so.
- [Changing the calls of the window can break sorting on the Mac] → The new commands come first, with the present tests carried over, before the phone uses them.
- [A phone with the old page still open] → Its requests get 404 and it says that it can't reach the app; opening it again loads the new page.
- [Large libraries on the phone] → 10,000 tracks are a few MB of JSON; a manual check covers an old iPhone. Tags that the screens don't show are left out.
- [Both devices write the same tags] → `lock_files` runs them one after the other; the last one wins, as today.
- [Scope] → Sections 2 to 7 of tasks.md each leave a working app, so it can be merged in parts.

## Migration Plan

Paired phones, port and address stay. `draft.json` without a revision or `created` counts as 0 for each, and an older app version ignores the field. Going back to the version before needs no conversion.
