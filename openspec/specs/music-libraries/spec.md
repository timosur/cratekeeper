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
Duplicates and Unrated SHALL check only the active library. Files with the same name (case ignored) SHALL be duplicates; in Commercial only when the name exists in more than one genre.

#### Scenario: Same name in two Commercial genres
- **GIVEN** `Pop/x.mp3` and `Schlager/x.mp3` in Commercial
- **WHEN** the user opens Duplicates with Commercial active
- **THEN** both copies are listed and one can be kept or moved to another genre

#### Scenario: Same name in both libraries
- **GIVEN** `x.mp3` once in Electronic and once in Commercial
- **WHEN** the user opens Duplicates in either library
- **THEN** it is not listed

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

#### Scenario: Two devices at once
- **WHEN** the Mac keeps one copy and a phone keeps another copy of the same duplicate at the same time
- **THEN** one of them is done, the other is refused with "Duplicates have changed. Check the list and try again.", and one copy stays in its folder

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

### Requirement: Vinyls in both libraries
Vinyls, Add vinyl and Print stickers SHALL be available in both libraries and work on the active one.

#### Scenario: Add a commercial vinyl
- **GIVEN** Commercial is active
- **WHEN** the user adds a release and finishes it
- **THEN** its tracks are in Commercial's incoming folder and the record is listed under Vinyls only while Commercial is active

#### Scenario: Switching from a vinyl screen
- **WHEN** the user switches libraries on Vinyls, Print stickers or Add vinyl
- **THEN** the same screen shows the other library's records or drafts

#### Scenario: Unanswered print question
- **GIVEN** "Did it print?" is unanswered in one library
- **WHEN** the user switches to the other library
- **THEN** the question is not shown there and is still open after switching back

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

#### Scenario: Asked on the Mac
- **WHEN** the target folder has a file of that name
- **THEN** a dialog offers "Keep both", "Overwrite" and "Cancel", and nothing is moved until the user chooses

#### Scenario: Asked on the phone
- **WHEN** the same happens on the phone
- **THEN** only "Keep both" and "Cancel" are offered

### Requirement: Genre pages on the Sort screen
On the Mac, the Sort screen SHALL show the library's genres by name in pages of nine pads, so that a track can be sorted into any of them. `1`–`9` and `Enter` SHALL act on the page shown. The page SHALL stay the same after a track is moved and while other screens are open.

#### Scenario: More than nine genres
- **WHEN** the library has 12 genres and the Sort screen is opened for the first time
- **THEN** the pads show genres 1 to 9, with "Page 1 of 2" and the buttons "Previous genres" and "Next genres"

#### Scenario: Sort into a genre on the second page
- **WHEN** the library has 12 genres, page 2 is shown and the user presses `1` or `Enter`
- **THEN** the track moves into the tenth genre

#### Scenario: Empty pad
- **WHEN** the library has 12 genres, page 2 is shown and the user presses `4`
- **THEN** nothing is moved, and pads 4 to 9 say "Empty"

#### Scenario: Switch pages by key
- **WHEN** the user presses `G`
- **THEN** the next page is shown, and after the last page the first one

#### Scenario: Back from the first page
- **WHEN** page 1 is shown and the user clicks "Previous genres"
- **THEN** the last page is shown

#### Scenario: Nine genres or fewer
- **WHEN** the library has nine genres
- **THEN** no page number and no page buttons are shown, and `G` changes nothing

#### Scenario: Shown page disappears
- **WHEN** page 2 is shown and a rescan finds only nine genres
- **THEN** the pads show these nine genres
