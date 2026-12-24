# Spec Delta

## ADDED Requirements

### Requirement: Move an unrated track back to sorting
The Unrated screen SHALL let the user move the shown track into the active library's incoming folder. The move SHALL NOT change the file's content.

#### Scenario: Electronic
- **GIVEN** `House/2019/x.mp3` is shown on Unrated and the incoming folder is `00 New`
- **WHEN** the user clicks "Back to sorting"
- **THEN** the file is at `00 New/x.mp3`, the app says "Back to sorting: x.mp3", the next unrated track is shown, and Sort lists `x.mp3`

#### Scenario: Commercial
- **GIVEN** `Pop/x.mp3` is shown on Unrated in Commercial and the incoming folder is `00_NEW_IN`
- **WHEN** the user clicks "Back to sorting"
- **THEN** the file is at `00_NEW_IN/x.mp3`

#### Scenario: Clicked twice
- **WHEN** the user clicks "Back to sorting" again, or presses `1`–`5`, while the move still runs
- **THEN** only the first track is moved and no track is rated

#### Scenario: Hint about rekordbox
- **WHEN** the user points at "Back to sorting"
- **THEN** the hint says "Moves the file to the incoming folder. Sort it again before the next rekordbox export, or rekordbox loses its cues."

### Requirement: Moving back to sorting never loses a file
Moving a track back to sorting SHALL NOT overwrite a file. If the move fails, the track SHALL stay in its genre folder and on Unrated.

#### Scenario: Same name in the incoming folder
- **GIVEN** `00 New/x.mp3` exists
- **WHEN** the user moves `House/2019/x.mp3` back to sorting
- **THEN** the existing file is unchanged, the moved one is `00 New/x (1).mp3`, and the message names `x (1).mp3`

#### Scenario: Incoming folder is gone
- **GIVEN** the incoming folder was deleted while the app is open
- **WHEN** the user clicks "Back to sorting"
- **THEN** the track stays, no folder is created, and the app says "Moving back to sorting failed: No incoming folder found. Expected 00 New or 00_NEW_IN."

#### Scenario: File is gone
- **GIVEN** the shown track was removed in Finder
- **WHEN** the user clicks "Back to sorting"
- **THEN** nothing is moved and the app says "Moving back to sorting failed: Source file no longer exists."

### Requirement: Undo a move back to sorting
Undo SHALL move the track back to the genre folder it came from.

#### Scenario: Undo
- **GIVEN** the user moved `House/2019/x.mp3` back to sorting
- **WHEN** the user presses `⌘Z`
- **THEN** the track is at `House/2019/x.mp3`, listed on Unrated again and gone from Sort

#### Scenario: Original path taken
- **GIVEN** another file is at `House/2019/x.mp3` meanwhile
- **WHEN** the user presses `⌘Z`
- **THEN** undo is refused, both files are unchanged, and the step is kept
