# Spec Delta

## ADDED Requirements

### Requirement: Move a track to the other library
The Sort screen SHALL let the user move the selected incoming track into the incoming folder of the other library, in both directions. The move SHALL NOT require a rating or a year and SHALL NOT change the file's content.

#### Scenario: Electronic to Commercial
- **GIVEN** `Electronic/00 New/x.mp3` is selected on the Sort screen and Commercial has the incoming folder `00 New`
- **WHEN** the user clicks "To Commercial"
- **THEN** the file is at `Commercial/00 New/x.mp3`, it is gone from Electronic's Sort list, and the app says "Moved to Commercial: x.mp3"

#### Scenario: Commercial to Electronic
- **GIVEN** `Commercial/00 New/x.mp3` is selected on the Sort screen and Electronic has the incoming folder `00_NEW_IN`
- **WHEN** the user clicks "To Electronic"
- **THEN** the file is at `Electronic/00_NEW_IN/x.mp3`

#### Scenario: Incoming track without rating and year
- **GIVEN** an unrated track without a year tag is selected on the Sort screen in Electronic
- **WHEN** the user clicks "To Commercial"
- **THEN** the track is moved, playback of it stops, and it is gone from the list

#### Scenario: Sorting it there
- **WHEN** the user then switches to the other library
- **THEN** the track is listed on the Sort screen with the stars it had

### Requirement: Moving to the other library never loses a file
A move to the other library SHALL NOT overwrite a file. If it fails or is interrupted, the original SHALL still be in place and no incomplete file SHALL be listed as a track.

#### Scenario: Same name in the incoming folder
- **GIVEN** `Commercial/00 New/x.mp3` exists
- **WHEN** the user moves another `x.mp3` from Electronic to Commercial
- **THEN** the existing file is unchanged, the moved one is `Commercial/00 New/x (1).mp3`, and the message names `x (1).mp3`

#### Scenario: Libraries on different disks
- **GIVEN** the two libraries are on different disks
- **WHEN** the user moves a track
- **THEN** the original is removed only after the complete file is in the other library

#### Scenario: Copy to the other disk fails
- **GIVEN** the two libraries are on different disks
- **WHEN** the copy stops before it is complete
- **THEN** the original is unchanged, the app says "Moving to Commercial failed" with the reason, and no incomplete track is listed in either library

### Requirement: Track locked while it moves
While a move to the other library runs, the app SHALL NOT sort, rate or delete that track from the Sort or Library screen, nor start a second move to the other library. Other tracks SHALL stay usable.

#### Scenario: Acting on the moving track
- **GIVEN** `x.mp3` is being copied to Commercial on another disk
- **WHEN** the user sorts, rates or deletes it, or clicks "To Commercial" again
- **THEN** nothing happens to the file and the app says "Still moving x.mp3 to Commercial"

#### Scenario: Working on another track meanwhile
- **GIVEN** `x.mp3` is being copied and the user has selected `y.mp3`
- **WHEN** the copy ends and `x.mp3` leaves the list
- **THEN** `y.mp3` is still selected and keeps playing

#### Scenario: Library switched meanwhile
- **GIVEN** the user switched to the other library while the copy runs
- **WHEN** the copy fails
- **THEN** the app says "Moving x.mp3 to Commercial failed" with the reason

### Requirement: Other library not ready
When the other library has no usable incoming folder, a move to it SHALL be refused with a message that says what to do. Nothing SHALL be moved or created.

#### Scenario: Folder missing or disk not connected
- **WHEN** the user moves a track to Commercial and Commercial's folder does not exist
- **THEN** the track stays and the app says that Commercial's folder was not found, and to connect its disk or switch to Commercial and choose a folder

#### Scenario: No incoming folder
- **WHEN** the user moves a track to Commercial and its folder has no incoming folder
- **THEN** the track stays, no folder is created, and the app says to switch to Commercial and create `00 New` first

#### Scenario: Overlapping folders
- **WHEN** one library's folder lies inside the other's
- **THEN** the move is refused with the message that the folders overlap

### Requirement: Undo a move to the other library
Undo in the library the track came from SHALL move the track back to its original path, also across disks. An undo step whose file has left the other library's incoming folder SHALL be dropped with a message, so that earlier steps can be undone.

#### Scenario: Undo
- **GIVEN** the user moved `00 New/x.mp3` from Electronic to Commercial
- **WHEN** the user presses `⌘Z` with Electronic active
- **THEN** the track is back at `Electronic/00 New/x.mp3` and gone from Commercial's incoming folder

#### Scenario: Already sorted in the other library
- **GIVEN** the moved track was sorted into `Commercial/Pop` meanwhile
- **WHEN** the user presses `⌘Z` in Electronic twice
- **THEN** the first press moves nothing and says the track is no longer where it was moved to, and the second undoes the step before it

#### Scenario: Other disk not connected
- **GIVEN** the disk of the other library was disconnected after the move
- **WHEN** the user presses `⌘Z`
- **THEN** nothing is moved, the app says so, and the step can be undone once the disk is back

#### Scenario: Original path taken
- **WHEN** a file exists at the original path again
- **THEN** undo is refused, both files are unchanged, and the step is kept
