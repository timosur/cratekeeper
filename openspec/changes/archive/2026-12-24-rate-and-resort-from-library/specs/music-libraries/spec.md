# Spec Delta

## ADDED Requirements

### Requirement: Rate a track on Library
The Library screen SHALL let the user set a sorted MP3's star rating by clicking the stars in its row, in both libraries. The rating SHALL be saved in the file. Clicking the current star count SHALL clear it.

#### Scenario: Change a rating
- **GIVEN** `House/2019/x.mp3` has 3 stars
- **WHEN** the user clicks its fifth star on Library
- **THEN** the file has 5 stars, the row shows 5 stars, and the app says "Rated x.mp3: 5 stars"

#### Scenario: Clear a rating
- **GIVEN** `Pop/x.mp3` in Commercial has 3 stars
- **WHEN** the user clicks its third star
- **THEN** the file has no rating, the app says "Cleared rating: x.mp3", and Unrated lists the track

#### Scenario: Rate a track without stars
- **GIVEN** a track without stars is listed on Unrated
- **WHEN** the user rates it on Library
- **THEN** Unrated no longer lists it

#### Scenario: Rating can't be saved
- **GIVEN** the file was removed in Finder
- **WHEN** the user clicks a star
- **THEN** the row keeps its old stars, nothing is added to undo, and the app says why

#### Scenario: Hint about rekordbox
- **WHEN** the user opens Library
- **THEN** the text above the list says "Tracks already in rekordbox keep the rating they have there."

### Requirement: Undo a rating made on Library
Undo SHALL give the track back the stars it had before it was rated on Library.

#### Scenario: Undo
- **GIVEN** the user changed a track on Library from 3 to 5 stars
- **WHEN** the user presses `⌘Z`
- **THEN** the file and its row have 3 stars again

#### Scenario: Undo fails
- **GIVEN** the file was removed in Finder after it was rated
- **WHEN** the user presses `⌘Z`
- **THEN** the app says why and the step is kept

### Requirement: Move a track back to sorting from Library
The Library screen SHALL let the user move a sorted track into the active library's incoming folder. The move SHALL NOT change the file's content, its stars included, and SHALL NOT overwrite a file.

#### Scenario: Move
- **GIVEN** `House/2019/x.mp3` with 4 stars is on Library and the incoming folder is `00 New`
- **WHEN** the user clicks "Back to sorting" in its row
- **THEN** the file is at `00 New/x.mp3` with 4 stars, the app says "Back to sorting: x.mp3", Library no longer lists it and Sort does

#### Scenario: Same name in the incoming folder
- **GIVEN** `00_NEW_IN/x.mp3` exists in Commercial
- **WHEN** the user moves `Pop/x.mp3` back to sorting
- **THEN** the existing file is unchanged, the moved one is `00_NEW_IN/x (1).mp3`, and the message names `x (1).mp3`

#### Scenario: Move fails
- **GIVEN** the incoming folder was deleted while the app is open
- **WHEN** the user clicks "Back to sorting"
- **THEN** the track stays in its folder and on Library, and the app says "Moving back to sorting failed: No incoming folder found. Expected 00 New or 00_NEW_IN."

#### Scenario: Clicked again while running
- **WHEN** the user clicks "Back to sorting" or a star while a rating or a move back to sorting still runs
- **THEN** the second click does nothing

#### Scenario: Undo
- **GIVEN** the user moved `House/2019/x.mp3` back to sorting from Library
- **WHEN** the user presses `⌘Z`
- **THEN** the track is at `House/2019/x.mp3`, on Library again and gone from Sort

#### Scenario: Hint about rekordbox
- **WHEN** the user points at "Back to sorting"
- **THEN** the hint says "Moves the file to the incoming folder. Sort it again before the next rekordbox export, or rekordbox loses its cues."
