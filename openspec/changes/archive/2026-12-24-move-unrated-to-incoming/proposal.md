# Proposal

## Why

While rating sorted tracks on Unrated, the user sometimes hears that a track is in the wrong genre. Today it has to be moved in Finder, where the app can't undo it.

## What Changes

- **Unrated** gets a button **Back to sorting** that moves the shown track into the active library's incoming folder (`00 New` or `00_NEW_IN`). It is then listed on Sort, and the next unrated track follows.
- The file's tags are not changed. It has no stars, so it is rated on Sort before it moves into a genre, as usual.
- If the incoming folder already has a file of the same name, both are kept: the moved one gets a number, `x (1).mp3`.
- `⌘Z` moves the track back to the genre folder it came from.

It works the same in both libraries. In Electronic, Sort proposes the year from the track's tag, not the year folder it was in.

Out of scope:

- The same button on Library, Duplicates or Vinyls, and moving several tracks at once.
- Picking the new genre directly on Unrated.
- A hotkey.
- Changing what an export does with a track that is not sorted: it removes the track from rekordbox, including its cues. The button's hint and the README say so.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `music-libraries`: adds moving an unrated sorted track back to the incoming folder, and undoing it.

## Impact

- `src-tauri/src/moves.rs`, `lib.rs`: one new command.
- `src/library/libraryActions.ts`, `src/screens/UnratedPage.tsx`, and the footer style now in `DuplicatesPage.module.css`.
- `README.md`.
- No new dependency. Export, backup and vinyl code are unchanged.
