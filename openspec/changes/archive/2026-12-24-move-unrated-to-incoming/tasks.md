# Tasks

## 1. Move back to sorting

- [x] 1.1 Add and register `move_to_incoming`; verify with Rust tests on temp folders: Electronic to `00 New` and Commercial to `00_NEW_IN` with unchanged content, a taken name numbered with the existing file unchanged, undo to the original path, and undo refused with both files unchanged when that path is taken
- [x] 1.2 Verify with Rust tests that it refuses a missing incoming folder (none is created), a missing file, a path outside the root and a path already in the incoming folder, each leaving files in place and with the message from the spec
- [x] 1.3 Verify with a Rust test on `rbl_db::fixture` that an exported track moved back and sorted into another genre before the next export keeps its rekordbox row; extend an existing test if it covers this
- [x] 1.4 Add `moveUnratedToIncoming` to `libraryActions.ts` and make undo's action log text neutral; verify with frontend tests (mocked `invoke`): the track leaves the list, the undo entry is added and the lists are refreshed; a numbered name is in the message; a second click and a rating during the move do nothing; a failure leaves list and undo stack unchanged; a failed refresh is not reported as a failed move; undo refreshes the lists, and a refused undo keeps the step
- [x] 1.5 Add the footer with the button and its hint to `UnratedPage.tsx`, sharing Duplicates' footer style; verify with `npm run check`
- [x] 1.6 Update `README.md`: the button under Unrated, undo, and sorting again before the next rekordbox export; verify the labels match the app

## 2. Manual checks

On a copy of some tracks, not the real library:

- [x] 2.1 Manual: in both libraries, move a playing track back; playback stops, the next track shows, the track is on Sort, and `⌘Z` puts it back on Unrated
- [x] 2.2 Manual: the footer fits in light and dark mode at the smallest window width, the hint shows, Duplicates' footer looks as before, and the button works with Tab and then Enter or Space
