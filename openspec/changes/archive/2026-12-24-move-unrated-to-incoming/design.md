# Design

## Context

See proposal.md for why. What shapes the approach:

- `move_to_other_library` in `moves.rs` already moves a file into an incoming folder with `find_incoming_dir`, `unique_candidate` and `rename_with_retry`.
- `rateUnrated` in `libraryActions.ts` already removes the shown track from the list and lets the next one follow. `ratingBusyRef` blocks a second rating meanwhile.
- An export deletes the rekordbox row of a file that is gone from its path, unless exactly one sorted, not yet imported file has the same name (`follow_moved_files` in `export/db.rs`). A track waiting in the incoming folder is not sorted.

## Goals / Non-Goals

**Goals:**
- Reuse the existing move, naming and undo code.

**Non-Goals:**
- Changing the export.

## Decisions

- **New command `move_to_incoming(root, path)`**, returning `MoveResult`. It refuses a path that is not under `root` or is already in the incoming folder. Alternative: `execute_move` from the UI; the UI would have to know the incoming folder and find a free name itself. The path is compared as listed, not resolved, so a linked genre folder in Electronic still works. It is `async`, since such a link can lead to another disk.
- **Number a taken name, don't ask**, as for the move to the other library.
- **New action `moveUnratedToIncoming`** next to `rateUnrated`, guarded by the same `ratingBusyRef`, so clicks and the keys `1`–`5` can't hit the next track while a move runs. After the move it adds the undo entry, removes the track from the Unrated list and calls `data.refresh()`, as undo does. That updates Sort, Library and Duplicates. An error from `refresh` is reported as its own and not as a failed move.
- **Undo needs no new code**: the entry is `{ from_path, to_path }`. Its action log text "restored to incoming" becomes "restored", because it is wrong for this move.

**Layout and states:** A footer in the card, as on Duplicates: the text "Wrong genre?" and the button "Back to sorting". Duplicates' footer style moves to `shared.css` for both. The button is reached with Tab and pressed with Enter or Space (`keepKeyOnButton`); there is no hotkey. The card, and so the button, is only there when a track is shown, so the empty and loading states don't change. Success and errors use toast and status bar through `report`. Playback stops with the track that leaves; after a refused move it goes on.

**Stopped halfway:** On one disk the rename is atomic. For a linked folder on another disk the existing copy fallback applies, which removes the original last.

## Risks / Trade-offs

- [Exporting to rekordbox before the track is sorted again removes it there, with its cues] → The button's hint and the README say to sort it first. Sorted first under the same name, it keeps them. A numbered name (`x (1).mp3`) always becomes a new track in rekordbox.
- [`refresh` selects the first track on Sort again] → Same as after undo. Accepted.
- [The empty genre or year folder stays] → Same as when a duplicate is moved. Accepted.
