# Tasks

## 1. Rate on Library

- [x] 1.1 Add `rateLibraryTrack` and the undo entry with the previous stars; verify with frontend tests (mocked `invoke`): changing and clearing a rating update the row and the message, the Unrated list is read again, undo writes the previous stars, a failed rating changes neither row nor undo, a failed undo keeps the step, and a second click while one runs does nothing
- [x] 1.2 Show clickable `RatingStars` in the Library rows, reachable by keyboard, and add the rekordbox sentence to the text above the list; verify with `npm run check`
- [x] 1.3 Update `README.md`: rating under Library, tracks already in rekordbox keep their rating, and undo; verify the labels match the app

## 2. Back to sorting on Library

- [x] 2.1 Turn `moveUnratedToIncoming` into `moveBackToSorting(ctx, path)` and use it on Unrated; verify that its existing tests pass and with new frontend tests that the track leaves the Library list, a numbered name is in the message, a failure leaves list and undo unchanged, a click while a rating or move runs does nothing, and undo moves it back
- [x] 2.2 Extend the Rust test `a_sorted_track_moves_back_to_incoming_unchanged_and_undo_returns_it` if it doesn't cover a rated file; verify that the stars stay
- [x] 2.3 Add the "Back to sorting" button with its hint to the Library rows, reachable by keyboard; verify with `npm run check`
- [x] 2.4 Update `README.md`: the button under Library; verify the label matches the app

## 3. Manual checks

On a copy of some tracks, not the real library:

- [x] 3.1 Manual: in both libraries, change, clear and undo a rating, and move a playing track back to sorting and undo it; Library, Sort and Unrated show the right tracks
- [x] 3.2 Manual: the row fits in light and dark mode at the smallest window width, both hints show, and stars and buttons work with Tab and then Enter or Space
