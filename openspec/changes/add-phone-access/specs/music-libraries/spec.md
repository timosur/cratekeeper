# Spec Delta

## ADDED Requirements

### Requirement: File changes don't overlap
Moves, trash, ratings, undo and rekordbox exports SHALL run one after the other, whether they come from the Mac or a phone. The window SHALL stay usable while one waits.

#### Scenario: Rating and move at once
- **WHEN** one device rates a track while the other moves it
- **THEN** the file exists once afterwards, and the later action either works on it or says "Source file no longer exists."

#### Scenario: Export while the phone sorts
- **WHEN** a track is sorted on the phone during a rekordbox export
- **THEN** the track is moved after the export has finished

#### Scenario: Long copy
- **WHEN** a move copies a file to another disk and the user rates another track meanwhile
- **THEN** the window can still be used, and the rating is saved once the copy is done

### Requirement: A move never replaces a file unasked
A move SHALL replace a file only if the user chose to overwrite it. This SHALL also hold for a file that appeared at the target after the app checked for one.

#### Scenario: File appears after the check
- **WHEN** the target was free when the app checked, and a file of that name is there when the move starts
- **THEN** both files stay as they are and the app says "A file with this name has just appeared in the target folder. Try again."

#### Scenario: Numbered name taken after the check
- **WHEN** the user chose to rename, and the numbered name has been taken meanwhile
- **THEN** both files stay as they are and the app says "A file with this name has just appeared in the target folder. Try again."
