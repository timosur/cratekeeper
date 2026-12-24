# Proposal

## Why

A new track sometimes lands in the wrong library's incoming folder: a wedding hit among the Electronic downloads, or a club track in Commercial. Today the user has to move the file in Finder, where the app can't undo it.

## What Changes

- **Sort** gets a button that moves the selected incoming track into the other library's incoming folder: **To Commercial** in Electronic, **To Electronic** in Commercial. It needs neither a rating nor a year, since the track is sorted again in the other library.
- The track lands in the other library's incoming folder (`00 New` or `00_NEW_IN`) and is rated and sorted there as usual. Tags and stars in the file stay as they are.
- If that folder already has a file of the same name, both are kept: the moved one gets a number, `x (1).mp3`. Nothing is overwritten.
- It works when the libraries are on different disks.
- `⌘Z` in the library the track came from moves it back. If the track has left the other incoming folder meanwhile, undo says so and drops that step, so earlier steps can still be undone.

Both directions behave the same; the libraries' different genre layouts play no part, since the track goes from one incoming folder to the other.

Out of scope:

- Copying a track so it is in both libraries, moving several tracks at once, and moving straight into a genre of the other library.
- Tracks that are already sorted into a genre, and so any button on Library, Duplicates, Unrated or Vinyls.
- A hotkey.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `music-libraries`: adds moving a track to the other library's incoming folder, and undoing it.

## Impact

- `src-tauri/src/moves.rs`, `library.rs`, `backup.rs`, `lib.rs`: one new command; moves and undo work across disks.
- `src/library/libraryActions.ts`, `src/screens/sort/SortPage.tsx`.
- `README.md`.
- No new dependency. Exports, backup and vinyl code are unchanged in behavior.
