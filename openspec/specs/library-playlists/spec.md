# library-playlists Specification

## Purpose

Lets the user build their own lists of tracks in each library, to play them in the app and copy them to an SD card, without touching rekordbox.

## Requirements

### Requirement: Playlists per library
Each library SHALL have its own playlists, stored in `playlists.json` in its root folder. A playlist SHALL have a name and an ordered list of tracks, each named by its path below the root. A library without the file SHALL have no playlists, and nothing SHALL be written until the user changes one.

#### Scenario: Separate libraries
- **GIVEN** Electronic has the playlist "Car"
- **WHEN** the user switches to Commercial
- **THEN** "Car" is not listed

#### Scenario: Nothing written by reading
- **WHEN** the user opens "Playlists" in a library without `playlists.json`
- **THEN** the view says "No playlists yet." and no file is created

### Requirement: Make and change playlists
The user SHALL be able to create a playlist ("New playlist"), rename it, delete it after confirming "Delete playlist <name>? The tracks stay in the library.", add a track to it from the track's row ("Add to playlist"), remove a track from it, and move a track up or down. Names SHALL be 1 to 100 characters, unique within the library (case ignored), and SHALL NOT contain `/` or `\`.

#### Scenario: Add from a row
- **WHEN** the user picks "Add to playlist" → "Car" on a Techno track
- **THEN** the track is the last of "Car" and the status says "Added to Car."

#### Scenario: Already in it
- **WHEN** the user adds a track that "Car" already holds
- **THEN** nothing changes and the status says "Already in Car."

#### Scenario: Name taken
- **WHEN** the user names a new playlist "car" while "Car" exists
- **THEN** it is not created and the app says "A playlist named Car already exists."

#### Scenario: Delete
- **WHEN** the user confirms deleting "Car"
- **THEN** the playlist is gone and no music file is moved or deleted

### Requirement: Missing tracks stay listed
A playlist entry whose file is no longer at its path SHALL stay in the playlist, shown greyed with "Not in the library any more", and SHALL be skipped when played. It SHALL show normally again once the file is back at that path.

#### Scenario: Trashed track
- **GIVEN** "Car" holds a.mp3
- **WHEN** a.mp3 is trashed
- **THEN** "Car" lists a.mp3 as "Not in the library any more"

#### Scenario: Undo brings it back
- **WHEN** the user undoes the trashing of a.mp3
- **THEN** "Car" shows a.mp3 normally again

### Requirement: Saving playlists never loses a change
A change SHALL be saved only if the playlists are as the device last read them. Otherwise nothing SHALL be written, the app SHALL say "Playlists were changed on another device. They have been read again; try once more." and read them again. A save SHALL replace the file only once the new one is fully written.

#### Scenario: Changed on the phone meanwhile
- **GIVEN** the Mac and the phone both show "Car"
- **WHEN** the phone adds a track and then the Mac renames "Car"
- **THEN** the rename is refused with that message and the Mac shows the phone's track in "Car"

#### Scenario: Interrupted save
- **WHEN** the app quits while saving the playlists
- **THEN** `playlists.json` holds either the old or the new playlists, never a part of them

#### Scenario: Unreadable file
- **WHEN** `playlists.json` is not valid
- **THEN** the view says "playlists.json can't be read: <reason>", saving is refused, and the file is not overwritten

### Requirement: Only paths inside the library
A playlist entry SHALL name a file below the library's root. A save holding an absolute path or a path with `..` SHALL be refused with "A playlist names a file outside the library." Playing an entry SHALL never open a file outside the root.

#### Scenario: Path from the phone
- **WHEN** a paired phone saves a playlist holding `../../etc/passwd`
- **THEN** nothing is written and the phone shows "A playlist names a file outside the library."
