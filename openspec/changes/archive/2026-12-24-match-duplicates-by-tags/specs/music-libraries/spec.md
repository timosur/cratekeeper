# Spec Delta

## MODIFIED Requirements

### Requirement: Duplicates and missing ratings per library
Duplicates and Unrated SHALL check only the active library. Files with the same name (case ignored) SHALL be duplicates; in Commercial only when the name exists in more than one genre.

#### Scenario: Same name in two Commercial genres
- **GIVEN** `Pop/x.mp3` and `Schlager/x.mp3` in Commercial
- **WHEN** the user opens Duplicates with Commercial active
- **THEN** both copies are listed and one can be kept or moved to another genre

#### Scenario: Same name in both libraries
- **GIVEN** `x.mp3` once in Electronic and once in Commercial
- **WHEN** the user opens Duplicates in either library
- **THEN** it is not listed

## ADDED Requirements

### Requirement: Duplicates by artist, title and length
Sorted tracks of the active library SHALL also be duplicates when their artist and title tags are equal, ignoring case and surrounding spaces, and each is at most 2 seconds longer than the shortest of them. This SHALL apply to all supported formats and also within one folder.

#### Scenario: Different file names
- **GIVEN** `Melodic Techno/2021/15393810_x.mp3` and `Melodic Techno/2024/x.mp3` with the same artist, title and length
- **WHEN** the user opens Duplicates in Electronic
- **THEN** both are listed as copies of one track

#### Scenario: Same folder
- **GIVEN** `Pop/a.mp3` and `Pop/b.mp3` in Commercial with the same artist, title and length
- **WHEN** the user opens Duplicates
- **THEN** both are listed as copies of one track

#### Scenario: Another version
- **GIVEN** two tracks of the same artist, one titled "Dance Story (Original Mix)" and one "Dance Story (Timo Jahns Remix)"
- **WHEN** the user opens Duplicates
- **THEN** they are not listed as copies of each other

#### Scenario: Different length
- **GIVEN** two tracks with the same artist and title whose lengths differ by 3 seconds
- **WHEN** the user opens Duplicates
- **THEN** they are not listed as copies of each other

#### Scenario: Lengths in small steps
- **GIVEN** three tracks with the same artist and title that are 300, 302 and 304 seconds long
- **WHEN** the user opens Duplicates
- **THEN** only the first two are listed as copies of one track

#### Scenario: Missing information
- **GIVEN** two differently named tracks without an artist, a title or a readable length
- **WHEN** the user opens Duplicates
- **THEN** they are not listed as copies of each other

### Requirement: Only real matches share a group
Every two copies shown together SHALL match each other by file name, or by tags and length. The same set of copies SHALL be listed once.

#### Scenario: Name and tags match
- **GIVEN** two copies with the same file name, artist, title and length
- **WHEN** the user opens Duplicates
- **THEN** the track is listed once

#### Scenario: One file matches two others differently
- **GIVEN** A and B share only their file name, and B and C share only artist, title and length
- **WHEN** the user opens Duplicates
- **THEN** A with B and B with C are listed separately, so keeping A does not trash C

### Requirement: Tell copies apart
Duplicates SHALL show the file name of each copy and warn about cues in rekordbox. Until the first check of a library folder is done, it SHALL NOT say that there are no duplicates or list those of another folder.

#### Scenario: Copies in one folder
- **WHEN** two copies are in the same folder
- **THEN** each row shows its file name, and the hint and accessible name of its Keep button contain it

#### Scenario: Cue warning
- **WHEN** a duplicate is shown
- **THEN** the screen says "Cues in rekordbox belong to one copy. If you keep a copy with another file name, they are lost at the next export."

#### Scenario: First check running
- **WHEN** the user opens Duplicates before the first check is done
- **THEN** the screen says "Checking for duplicates…" and the window stays usable

#### Scenario: Nothing found
- **WHEN** the check is done and found nothing
- **THEN** the screen says "No duplicates in Electronic." or "No duplicates in Commercial."

#### Scenario: First check fails
- **WHEN** the first check fails
- **THEN** the screen says "The duplicate check failed. Rescan to try again." and the status bar shows "Duplicate check failed" with the reason, also after another failed rescan or after leaving the screen and coming back

#### Scenario: Another folder picked
- **GIVEN** duplicates of one library folder are listed
- **WHEN** the user picks another folder for this library
- **THEN** the old list is gone and the screen says "Checking for duplicates…" until the new folder is checked

### Requirement: Resolving a duplicate never loses the track
Before it trashes a copy, the app SHALL check that all copies shown are still duplicates in the library. It SHALL resolve only one duplicate at a time. Copies that aren't kept SHALL go to `_BACKUP_ORGANIZE/_TRASH`.

#### Scenario: Keep one of two names
- **GIVEN** two copies with different file names
- **WHEN** the user keeps one
- **THEN** the other is in the trash, the kept file is unchanged, and `⌘Z` restores the other to its folder

#### Scenario: Second click while resolving
- **GIVEN** the user clicked Keep on one copy and it still runs
- **WHEN** the user clicks Keep on the other copy
- **THEN** the second click does nothing and the first copy stays in place

#### Scenario: Deleting or undoing while resolving
- **GIVEN** the user clicked Keep and it still runs
- **WHEN** the user deletes a track on Library or presses `⌘Z`
- **THEN** no file is moved by it and the app says "Still resolving a duplicate. Try again in a moment."

#### Scenario: Copy is gone
- **GIVEN** a shown copy was removed or renamed in Finder
- **WHEN** the user clicks Keep on any copy of that track
- **THEN** nothing is trashed, the list is updated, and the app says "Duplicates have changed. Check the list and try again."

#### Scenario: Check fails before resolving
- **WHEN** the library can't be read when the user clicks Keep
- **THEN** nothing is trashed and the app says "Duplicate check failed" with the reason
