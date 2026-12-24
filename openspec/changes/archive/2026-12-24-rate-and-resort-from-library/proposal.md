# Proposal

## Why

While browsing Library, the user hears that a track has the wrong stars or sits in the wrong genre. Library can only delete it. Stars can be set only on Sort and, for tracks without any, on Unrated; "Back to sorting" exists only on Unrated, so a rated track in the wrong genre has to be moved in Finder.

## What Changes

- On **Library**, the stars in each row can be clicked to rate the track. As on Sort, clicking the current star count clears the rating.
- Each row gets a button **Back to sorting** that moves the track into the active library's incoming folder, exactly as on Unrated: tags and stars stay, a taken name gets a number.
- `⌘Z` takes back both: the previous stars return, or the track returns to its genre folder.

It works the same in Electronic and Commercial.

Out of scope:

- Changing the rating of a track that is already in rekordbox. Stars are copied into rekordbox only when a track is first added; the Library screen and the README say so.
- Hotkeys for rating on Library: it lists many tracks and has no selected one.
- Picking the new genre directly on Library, and changing several tracks at once.
- The same actions on Duplicates or Vinyls.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `music-libraries`: adds rating a sorted track and moving it back to sorting on the Library screen, and undoing both.

## Impact

- `src/library/libraryActions.ts`, `src/shared/tracks.ts` (undo entry), `src/screens/LibraryPage.tsx` with its CSS module, `src/App.tsx`, `src/screens/UnratedPage.tsx`.
- `README.md`.
- No Rust change: `set_track_rating` and `move_to_incoming` are used as they are. No new dependency.
