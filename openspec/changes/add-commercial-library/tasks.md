# Tasks

## 1. Folder layouts in the backend

- [x] 1.1 Add the library value (Electronic, Commercial) to the requests that depend on the layout and make the sorted-track walk return one group per genre for Commercial; verify with a unit test on a temp library with nested, empty and `.MP3` files, and that the existing walk tests still pass unchanged
- [x] 1.2 Plan moves without a year folder for Commercial; verify with unit tests for a track without a year, a name conflict, and Electronic still refusing a missing year
- [x] 1.3 Cover Duplicates and Unrated for Commercial; verify with unit tests for the same file name in two genres and for an unrated track

## 2. Roots

- [x] 2.1 Return ready, no incoming folder or folder missing from root detection, with `~/Music/Library/Commercial` as Commercial's default; verify with unit tests for all three and for a picked root never being swapped
- [x] 2.2 Add the command that creates `00 New`; verify with unit tests that it refuses a missing root and a root that already has `00 New` or `00_NEW_IN`
- [x] 2.3 Refuse a root equal to, inside or above the other library's root; verify with a unit test that includes a symlink
- [x] 2.4 Once the NAS backup is on `main`: give Commercial its own folder `Cratekeeper Backup Commercial`, keep backup progress in the shell, and update the README's backup section; verify with a unit test that backs up both libraries to one destination and finds Electronic's backup unchanged

## 3. rekordbox export

- [x] 3.1 Export Commercial to the `Commercial` folder with one playlist per genre and one Alltime Favs, in the database export; verify with a fixture-database test including a track moved between genres that keeps its row
- [x] 3.2 Delete only playlists of emptied Commercial genres; verify with a test that has a hand-made playlist, an emptied genre and a deleted genre folder
- [x] 3.3 Verify the libraries do not touch each other: a test exporting both, each with a `House` genre and a 5-star track, in both orders, comparing the other library's folders, playlists, favourites and tracks
- [x] 3.4 Do the same mapping in the XML export and refuse an Electronic genre named `Commercial` in both exports before writing; verify with unit tests
- [x] 3.5 Update the README's Write to Rekordbox DB and XML parts (Commercial folder, reused folder, what is deleted); verify the text against the tests of this group

## 4. Switching in the app

- [x] 4.1 Split `App` into a shell (active library, page, undo stacks) and the per-library component mounted with a key; verify in a headless browser with a mocked backend that a late result of the previous library never shows and that undo follows the active library
- [x] 4.2 Add the switch to the header and remember the active library and both roots; verify with the mocked backend that an existing `libraryRoot` stays Electronic's and that a reload restores Commercial
- [x] 4.3 Add the missing-folder and missing-incoming states with Create `00 New`, Choose folder and switch back; verify that declining calls no writing command
- [x] 4.4 Update the README's library layout section (two libraries, defaults, switch, `00 New`); verify it against the app

## 5. Screens in Commercial

- [x] 5.1 Hide the year controls, year filter and empty years, and enable moving with genre and rating only; verify with the mocked backend for both libraries
- [x] 5.2 Replace fixed Genre/Year texts, status bar and export messages with ones that fit the active library and name it; verify by reading each screen in both libraries
- [x] 5.3 Disable Vinyls and Add vinyl including `⌘5` and `⌘6` while Commercial is active, and go to Library when switching from them; verify with the mocked backend
- [x] 5.4 Update the README's feature and vinyl parts (vinyl only in Electronic, no year in Commercial); verify it against the app

## 6. Check in the built app

- [ ] 6.1 In the installed app, switch to the real Commercial library, confirm `00 New`, rate a track, sort one, undo it, and switch back; verify Electronic is unchanged
- [ ] 6.2 With rekordbox closed, export Commercial and then Electronic, and look at both in rekordbox; verify Electronic's folders and favourites are as before and `Commercial` has its genre playlists

## Workflow follow-up

- Archive this change after release.
