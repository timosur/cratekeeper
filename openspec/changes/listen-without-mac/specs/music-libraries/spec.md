# Spec Delta

## MODIFIED Requirements

### Requirement: Backup per library
Back up SHALL copy the active library into a folder that belongs to that library alone: `<backup folder>/Electronic` or `<backup folder>/Commercial`, with the same folders and files below it as the library folder, without `_BACKUP_ORGANIZE/_TRASH` and apps. Both libraries SHALL use the same chosen destination. Files that a backup replaces or that left the library SHALL be moved to `<backup folder>/_Cratekeeper/<Library>/Removed/<date>/`, never deleted.

#### Scenario: Back up both libraries
- **GIVEN** Electronic has been backed up to a share
- **WHEN** the user backs up Commercial to the same share
- **THEN** Commercial gets its own backup folder and no file of Electronic's backup is changed or moved

#### Scenario: Switch during a backup
- **WHEN** the user switches libraries while a backup is running
- **THEN** the backup of the first library continues, its progress stays visible, and no second backup can be started

#### Scenario: Same structure as on the Mac
- **WHEN** Electronic with `Techno/2024/a.mp3` and Commercial with `Pop/b.mp3` are backed up to `Music/Library` on the share
- **THEN** they are at `Music/Library/Electronic/Techno/2024/a.mp3` and `Music/Library/Commercial/Pop/b.mp3`

#### Scenario: Track moved or changed on the Mac
- **GIVEN** a.mp3 was backed up
- **WHEN** it is moved to another genre or its rating changes, and the library is backed up again
- **THEN** the backup has it as on the Mac and the earlier file is under `_Cratekeeper/Electronic/Removed/<date>/`

#### Scenario: A folder that is not a backup
- **GIVEN** the chosen folder holds a folder `Electronic` with files that Cratekeeper did not put there
- **WHEN** the user backs up Electronic
- **THEN** nothing is written or moved and the app says "<backup folder> already has a folder Electronic that is not a Cratekeeper backup. Choose another backup folder in Settings."

#### Scenario: Backup from before the new layout
- **GIVEN** the chosen folder holds `Cratekeeper Backup` from an earlier version
- **WHEN** the user backs up Electronic
- **THEN** the library is copied to `Electronic` and nothing in `Cratekeeper Backup` is changed or moved

#### Scenario: Interrupted
- **WHEN** the share disconnects halfway through a backup
- **THEN** no file in the library changed, no half-written file has a track's name in the backup, and the next backup continues

## ADDED Requirements

### Requirement: Automatic backup
Settings SHALL offer "Back up automatically", off until the user turns it on and remembered across restarts. While it is on, the app SHALL back up both libraries, one after the other, at start and every 15 minutes, if a backup folder is chosen and connected. It SHALL never run two backups at once.

#### Scenario: Both libraries
- **GIVEN** automatic backup is on and Electronic is shown
- **WHEN** 15 minutes have passed
- **THEN** new and changed files of Electronic and of Commercial are in the backup

#### Scenario: Off after an update
- **GIVEN** a backup folder was chosen in an earlier version
- **WHEN** the app starts
- **THEN** no backup runs until the user clicks "Back up" or turns on "Back up automatically"

#### Scenario: Share not connected
- **WHEN** an automatic backup is due and the share is not connected
- **THEN** nothing is copied, no message interrupts the user, and the next try is 15 minutes later

#### Scenario: Backup already running
- **WHEN** an automatic backup is due while one is running
- **THEN** no second one starts

#### Scenario: Library not in use
- **GIVEN** there is no Commercial folder
- **WHEN** an automatic backup runs
- **THEN** Electronic is backed up and nothing is reported about Commercial

#### Scenario: A file fails
- **WHEN** an automatic backup can't copy a file
- **THEN** the status bar says "Backup of Electronic incomplete: …" with the first failed file, as after "Back up"

### Requirement: Automatic backup stops before a large removal
An automatic backup SHALL change nothing in a library's backup if more than a quarter of the files in it are no longer in the library folder. The status bar SHALL say "<Library> was not backed up automatically: <n> of <m> files are gone from its folder. Click Back up if that is right." The other library SHALL still be backed up. "Back up" SHALL work as always.

#### Scenario: Wrong folder picked
- **GIVEN** automatic backup is on and the backup of Electronic has 1,300 files
- **WHEN** the user picks another Electronic folder that lacks 1,000 of them and an automatic backup is due
- **THEN** no file is copied or moved, the index stays, and the status bar says that 1,000 of 1,300 files are gone

#### Scenario: The user confirms
- **GIVEN** an automatic backup stopped for that reason
- **WHEN** the user clicks "Back up"
- **THEN** the backup runs, the missing files are moved to `Removed`, and later automatic backups run again

#### Scenario: Ordinary clean-up
- **WHEN** 20 of 1,300 files were trashed since the last backup
- **THEN** the automatic backup runs

#### Scenario: Tracks moved to other genres
- **WHEN** more than a quarter of the files were moved to another genre since the last backup
- **THEN** the automatic backup stops too, since their old places are empty

### Requirement: Age of the backup
Settings SHALL show under the backup folder when each library was last backed up completely: "Electronic: <date and time>. Commercial: <date and time>.", or "never".

#### Scenario: One library never backed up
- **GIVEN** Electronic was backed up today at 14:02 and Commercial never
- **WHEN** the user opens Settings
- **THEN** it says when Electronic was backed up and "Commercial: never"

#### Scenario: Failed backup
- **WHEN** a backup fails or is incomplete
- **THEN** the date of the last complete one stays

#### Scenario: Another backup folder
- **WHEN** the user chooses another backup folder
- **THEN** both libraries say "never" until they are backed up there

### Requirement: The backup knows what the Mac knows
After copying, a backup SHALL write an index of the library's MP3s with their tags, stars, length and the date they were added on the Mac. It SHALL list only tracks whose current version is in the backup, and SHALL name them by their path below the library folder. The index SHALL replace the earlier one only once it is fully written.

#### Scenario: Date added
- **GIVEN** a track was added on the Mac on 1 December and first backed up on 20 December
- **WHEN** the index is written
- **THEN** it has 1 December

#### Scenario: Track that could not be copied
- **WHEN** a new track fails to copy
- **THEN** the index doesn't list it

#### Scenario: Stopped before the index
- **WHEN** the share disconnects while the index is written
- **THEN** the earlier index is still there and whole

#### Scenario: No paths of the Mac
- **WHEN** the index is written
- **THEN** it holds no folder of the Mac above the library folder
