# Proposal

## Why

The app only handles the Electronic library (`Genre/Year`). Tracks for weddings and parties live in a second library, `~/Music/Library/Commercial`, which has genre folders without years and has to be sorted, rated and put into rekordbox by hand. Event preparation, planned next, will match most wishes against Commercial, so it has to be a full library first.

## What Changes

- Two libraries, **Electronic** and **Commercial**, with a switch in the header. Each has its own root folder; the app remembers both roots and the last active library.
- Commercial defaults to `~/Music/Library/Commercial` and stores tracks as `Genre/<file>`, without year folders. Electronic keeps `Genre/Year/<file>`.
- A library without an incoming folder can be opened after confirming that the app creates `00 New` in it. Commercial has none today.
- Library, Sort, Duplicates and Unrated work on the active library. In Commercial, Sort needs no year and hides the year controls.
- Vinyls and Add vinyl stay with Electronic and are not available while Commercial is active, so record IDs keep a single sequence.
- Undo is kept per library.
- **Write to Rekordbox DB** and **Export XML** export the active library. Commercial goes into its own `Commercial` folder in rekordbox with one playlist per genre, so its `House` never mixes with Electronic's `House`. Electronic's place in rekordbox does not change.
- **Back up** (the NAS backup being added separately) copies the active library, with a separate backup folder per library.

Out of scope: more than two libraries, renaming them, moving tracks from one to the other, finding duplicates across both, and the existing `Events` folder.

## Capabilities

### New Capabilities

- `music-libraries`: the Electronic and Commercial libraries, their folder layouts, switching between them, and how the screens follow the active one.
- `rekordbox-export`: where each library's tracks and playlists go in rekordbox, and what an export leaves alone.

### Modified Capabilities

None.

## Impact

- `src-tauri/src/lib.rs`: root detection, creating the incoming folder, move planning, folder walk, duplicates, unrated, XML and database export.
- `src-tauri/src/backup.rs`: backup folder per library.
- `src/App.tsx`: library switch, state per library, year controls, tabs, texts that say Genre/Year.
- `src/Library.tsx`: no year filter when a library has no years.
- Disk: a new `00 New` folder in Commercial after confirmation; the trash, `rekordbox.xml` and database backups go into Commercial's own root.
- rekordbox `master.db`: a new top-level `Commercial` folder.
- README: libraries, layout and export sections.
