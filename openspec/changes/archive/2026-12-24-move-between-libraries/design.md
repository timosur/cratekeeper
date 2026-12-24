# Design

## Context

See proposal.md for why. What shapes the approach:

- `execute_move` and `undo_move` use `fs::rename`, which fails between disks. Each library can have a root on its own disk.
- Only the active library is mounted in the UI. The other one's root is in `localStorage` (`LIBRARIES[other].rootKey`) or is the default. `other_library()` in `library.rs` already resolves that for vinyl IDs and the overlap check.
- Switching libraries remounts all screens and reads the library again, so the target needs no notification.
- Undo entries are `{ from_path, to_path }` in one stack per library. An entry that fails stays on top and blocks those below it.

## Goals / Non-Goals

**Goals:**
- One small backend command that resolves and checks the target itself, reusing the existing move, naming and undo code.

**Non-Goals:**
- Changing how sorting, its conflict prompt or the trash work.

## Decisions

- **New command `move_to_other_library(library, root, other_root, path)`**, returning the existing `MoveResult`. It refuses a path outside `root`'s incoming folder, calls `check_library_root` for overlaps, finds the target with `other_library` and `find_incoming_dir`, names the file with `unique_candidate` and moves it. Alternative: `detect_library_root` plus `execute_move` from the UI; that spreads the checks over two calls and lets the UI name any target path.
- **Number a taken name, don't ask.** The incoming folder is a queue, so keeping both is always right, as `moveKept` does for duplicates. The skip/rename/overwrite prompt would only add a way to lose a file.
- **Fall back to a copy inside `rename_with_retry`**, so sorting, trash and undo get it too. When the rename fails because source and target are on different disks (`raw_os_error() == Some(18)`, EXDEV; `ErrorKind::CrossesDevices` is newer than the crate's `rust-version`):
  1. Copy to a hidden name ending in `.partial` in the target folder. The scans filter by extension, so it is never a track.
  2. Check the size, keep the modified date, and sync to disk.
  3. Rename to the final name, then remove the source.

  The copying and checking is the first half of `back_up_file` in `backup.rs`; it becomes a shared function. Any error before the rename removes the partial file. If the source can't be removed, the new copy is removed and the error reported.
- **`undo_move` returns whether it moved the file.** `false` means the file is gone although its folder is there: the UI drops the entry. A missing folder (disk not connected) stays an error and keeps the entry. This applies to every undo, since the blocked stack is the same problem there.
- **The new command and `undo_move` run as `async` commands**, like `backup_library`, so a copy between disks does not freeze the window.

**Layout and states:** One button between Undo and Delete in Actions on Sort, "To Commercial" / "To Electronic", with the title "Moves the file to Commercial's incoming folder". It is disabled without a selected track. It pauses the player rather than unloading it as Delete does, so the track still plays after a refused move. It is reached with Tab and pressed with Enter or Space (`keepKeyOnButton`); there is no hotkey. While a move runs, the status says "Moving to Commercial: x.mp3"; a second move, and sorting, rating or deleting the moving track on Sort or Library, only say "Still moving x.mp3 to Commercial". Other tracks stay usable, and the selected one stays selected when the move ends. A failure after a library switch is shown as a toast with the file name. Success and errors use toast and status bar through `report`, like Delete. Empty and loading states don't change.

**Stopped halfway:** On one disk the rename is atomic. Between disks, a crash during the copy leaves the original and a hidden `.partial` file; a crash between the last two steps leaves the complete track in both libraries. No case loses it.

## Risks / Trade-offs

- [**Delete record** on Vinyls is not blocked while one of its tracks is copied to another disk; the track can end up in the trash and in the other library] → Nothing is lost. Accepted.
- [Moving one track of a vinyl record splits the record over both libraries] → Allowed. IDs are unique across both, so nothing clashes; each library's Vinyls screen shows its part. README mentions it.
- [Switching to the other library while a copy between disks still runs shows it without the track; switching back before it ends still lists the moved track] → Rescan or the next switch shows it. Accepted.
- [Tests have one disk] → The copy is a function of its own and is tested directly; the fallback on a real second disk is a manual check with a disk image.
