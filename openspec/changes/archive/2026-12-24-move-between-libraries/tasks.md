# Tasks

## 1. Moves across disks

- [x] 1.1 Split copying to a partial file with its checks out of `back_up_file` into a shared function; verify the existing backup tests pass unchanged
- [x] 1.2 Add the copy fallback for different disks to `rename_with_retry`; verify with Rust tests on the copy function: content and modified date are kept and the source is gone; when the target can't be written, the source is unchanged and no partial file remains; a `.partial` file is not listed by the scans
- [x] 1.3 Let `undo_move` return `false` when the file is gone but its folder exists, make it async, and drop such an entry in `undoLast`; verify with a Rust test for file gone, folder gone and original path taken, and a frontend test (mocked `invoke`) that a dropped entry lets the next undo reach the one below while an error keeps it

## 2. Move to the other library

- [x] 2.1 Add and register `move_to_other_library`; verify with Rust tests on temp folders: both directions including `00_NEW_IN`, unrated track without a year, stars unchanged and listed by `scan_library` of the target, taken name numbered with the existing file unchanged, and undo back to the original path
- [x] 2.2 Verify with Rust tests that it refuses a missing root, a root without incoming folder (none is created), overlapping roots and a path outside the incoming folder, each leaving the file in place and with the message from the spec
- [x] 2.3 Add `moveToOtherLibrary` to `libraryActions.ts`: undo entry, lists, action log, messages, ignoring a second click while it runs; verify with a frontend test (mocked `invoke`) for success, a numbered name in the message, and failure leaving lists and undo stack unchanged
- [x] 2.4 Add the button to Actions on Sort; verify with `npm run check`
- [x] 2.5 Update `README.md`: the feature under Features, undo, and vinyl records split over both libraries; verify the labels match the app

## 3. Manual checks

On copies of both libraries, not the real ones:

- [x] 3.1 Manual: move a track in both directions; it leaves the list, playback stops, and after switching it is on Sort with its stars
- [x] 3.2 Manual: the button fits in Actions in light and dark mode, at the smallest window width, is reachable with Tab, and is pressed with Enter and Space without sorting the track or starting the player
- [x] 3.3 Manual: with Commercial on a disk image (`hdiutil create`), move a track there and undo it; eject the image and try both again: the messages say what to do, nothing is lost, and the track still plays after the refused move
- [x] 3.4 Manual: move a track, sort it in the other library, switch back and press `⌘Z` twice: the first says the track is gone, the second undoes the step before
- [x] 3.5 Manual: with a large file and Commercial on the disk image, click "To Commercial" before the audio has loaded: nothing starts playing. While the copy runs, play another track and click the button again: it keeps playing and the app says the first move is still running; when the copy ends, that track is still selected and playing
