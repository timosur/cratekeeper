# Design

## Context

See proposal.md for why. What shapes the approach:

- `set_track_rating` and `move_to_incoming` already take any path of the library. Their file safety is tested in Rust.
- `moveUnratedToIncoming` and `rateUnrated` in `libraryActions.ts` act on the track shown on Unrated. Undo of a rating always writes 0 stars, because Unrated tracks had none.
- `LibraryPage` rows are memoized; `onDelete` is passed through a ref so that status messages don't redraw them.
- The export copies a file's stars into rekordbox only when it adds the track (`export/db.rs`).

## Goals / Non-Goals

**Goals:**
- Reuse the commands, `RatingStars`, the undo stack and the busy guard.

**Non-Goals:**
- Changing the export or any Rust code.

## Decisions

- **`moveUnratedToIncoming(ctx)` becomes `moveBackToSorting(ctx, path)`** for both screens. It removes the path from the library and Unrated lists, then refreshes. Unrated passes its shown track. Alternative: a second function; it would repeat the error handling.
- **New action `rateLibraryTrack(ctx, path, stars)`** reads the previous stars from `data.library`, saves, updates the row, adds the undo entry and reloads the library, unrated and duplicate lists, as `deleteLibraryTrack` does. The reload also replaces an answer that was read before the rating changed.
- **New undo entry `{ path, stars }`** with the previous stars. The Unrated entry stays, since it also restores the list position.
- **Both actions use the existing `ratingBusyRef`**, so a rating and a move can't run at once on one file.
- **Callbacks stay stable**: `LibraryPage` gets `onRate` and `onBackToSorting` and passes them through refs like `onDelete`.

**Layout and states:** `RatingStars` takes the place of the read-only stars in the row, made smaller in `LibraryPage.module.css` so the 280 px info column still fits at the minimum window width of 960 px. "Back to sorting" sits next to "Delete" as a `ghost` button. Both are reached with Tab. Space is a global hotkey that stops playback and would swallow the press, so the stars and buttons use `keepKeyOnButton`, as on Unrated. The empty and loading states don't change. Success and errors go to the status bar; failures and moves also show a toast.

**Stopped halfway:** Nothing new: writing a rating and moving a file use the existing commands. The user undoes both with `⌘Z`.

## Risks / Trade-offs

- [The user expects new stars to reach rekordbox] → The text on Library and the README say that tracks already there keep their rating.
- [Exporting before the track is sorted again removes it from rekordbox, with its cues] → Same hint as on Unrated.
- [A misclick on small stars changes a rating] → `⌘Z` restores the previous stars.
- [Every rating reads the library's tags again] → Same as after a delete; it runs in the background and the row updates at once.
