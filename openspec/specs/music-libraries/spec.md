# music-libraries Specification

## Purpose

Lets the user keep electronic and commercial music in two separate libraries with different folder layouts and work on either one with the same screens.

## Requirements

### Requirement: Two libraries
The app SHALL offer the libraries Electronic and Commercial, show which one is active, and let the user switch between them from every screen. It SHALL remember the last active library across restarts.

#### Scenario: Switch library
- **GIVEN** Electronic is active on the Library screen
- **WHEN** the user switches to Commercial
- **THEN** playback stops and the Library screen lists only Commercial's tracks

#### Scenario: Restart
- **WHEN** the user quits with Commercial active and opens the app again
- **THEN** Commercial is active

#### Scenario: Switch while tracks are loading
- **WHEN** the user switches libraries before the previous one has finished loading
- **THEN** no track, count or message of the previous library appears in the new one

### Requirement: Library roots
Each library SHALL have its own root folder that the user can change without affecting the other. Commercial SHALL default to `~/Music/Library/Commercial`. A root chosen before this change SHALL stay the root of Electronic.

#### Scenario: Existing installation
- **GIVEN** the user had picked a custom root in an earlier version
- **WHEN** the new version starts for the first time
- **THEN** Electronic is active with that root

#### Scenario: Default Commercial folder is missing
- **WHEN** the user switches to Commercial and its root folder does not exist
- **THEN** the app says so, creates nothing, and lets the user pick a folder or switch back

#### Scenario: Same folder for both
- **WHEN** the user picks a root that is the other library's root, or lies inside or above it
- **THEN** the app refuses it and keeps the previous root

### Requirement: Missing incoming folder
When a library's root exists but has no incoming folder, the app SHALL offer to create `00 New` there and SHALL NOT create it without confirmation.

#### Scenario: Create the folder
- **GIVEN** Commercial has genre folders but no incoming folder
- **WHEN** the user switches to it and confirms creating `00 New`
- **THEN** the folder is created and the library loads with nothing to sort

#### Scenario: Decline
- **WHEN** the user does not confirm
- **THEN** nothing is written and the user can switch back or pick another folder

### Requirement: Folder layout per library
Electronic SHALL store sorted tracks as `Genre/Year/<file>` and Commercial as `Genre/<file>`. Every media file inside a Commercial genre folder, including its subfolders, SHALL count as sorted into that genre.

#### Scenario: Existing Commercial tracks
- **GIVEN** `Commercial/Pop/Falco - Der Kommissar.mp3`
- **WHEN** Commercial is active
- **THEN** the track is listed under the genre Pop without a year

#### Scenario: No year filter
- **WHEN** the Library screen shows Commercial
- **THEN** it offers the genre and text filters but no year filter

### Requirement: Sorting without a year
In Commercial, moving a track SHALL require only a genre and, for MP3s, a rating. The year controls SHALL NOT be shown. Conflicts SHALL be handled as in Electronic.

#### Scenario: Track without a year tag
- **GIVEN** a rated MP3 without a year tag in Commercial's incoming folder
- **WHEN** the user picks the genre Schlager
- **THEN** the file is moved to `Commercial/Schlager/`

#### Scenario: Electronic still needs a year
- **WHEN** a track without a move year is loaded in Electronic
- **THEN** the genres stay disabled until a year is set

### Requirement: Duplicates and missing ratings per library
Duplicates and Unrated SHALL check only the active library. In Commercial, a duplicate SHALL be a file name that exists in more than one genre.

#### Scenario: Same name in two Commercial genres
- **GIVEN** `Pop/x.mp3` and `Schlager/x.mp3` in Commercial
- **WHEN** the user opens Duplicates with Commercial active
- **THEN** both copies are listed and one can be kept or moved to another genre

#### Scenario: Same name in both libraries
- **GIVEN** `x.mp3` once in Electronic and once in Commercial
- **WHEN** the user opens Duplicates in either library
- **THEN** it is not listed

### Requirement: Undo per library
Undo SHALL only revert actions made in the active library. Switching SHALL NOT discard the other library's undo history while the app is running.

#### Scenario: Undo after switching
- **GIVEN** the user moved a track in Electronic and then switched to Commercial
- **WHEN** the user presses `⌘Z` before doing anything in Commercial
- **THEN** nothing is moved and the app says there is nothing to undo

#### Scenario: Undo after switching back
- **WHEN** the user then switches back to Electronic and presses `⌘Z`
- **THEN** the track moved there is restored

### Requirement: Backup per library
Back up SHALL copy the active library into a backup folder that belongs to that library alone. Electronic SHALL keep using the folder of existing backups. Both libraries SHALL use the same chosen destination.

#### Scenario: Back up both libraries
- **GIVEN** Electronic has been backed up to a share
- **WHEN** the user backs up Commercial to the same share
- **THEN** Commercial gets its own backup folder and no file of Electronic's backup is changed or moved

#### Scenario: Switch during a backup
- **WHEN** the user switches libraries while a backup is running
- **THEN** the backup of the first library continues, its progress stays visible, and no second backup can be started

### Requirement: Vinyl only in Electronic
Vinyls and Add vinyl SHALL be available only while Electronic is active, so all records share one ID sequence.

#### Scenario: Commercial active
- **WHEN** Commercial is active
- **THEN** the Vinyls and Add vinyl tabs are disabled and their shortcuts do nothing

#### Scenario: Switching from a vinyl screen
- **WHEN** the user switches to Commercial from Vinyls or Add vinyl
- **THEN** the Library screen opens
