# dj-sets Specification

## Purpose

Lets the user keep recordings of the DJ sets they played in the Electronic library, apart from the tracks: filed by date, described, with track lists, and easy to listen to again.

## Requirements

### Requirement: Sets are not tracks
Audio files below `01 Sets` in Electronic SHALL be sets. They SHALL NOT appear on Sort, Library, Unrated or Duplicates, count as "In library" on Get music, or be exported to rekordbox. `01 Sets` SHALL NOT be offered as a genre or accepted as the name of a new one in either library, whatever its case.

#### Scenario: Not a genre
- **GIVEN** `01 Sets/2024/2024-11-22 einstein.mp3` in Electronic
- **WHEN** the library is read
- **THEN** "01 Sets" is no genre on Sort, and the set is not listed on Library, Unrated or Duplicates

#### Scenario: Not exported
- **WHEN** Electronic is exported to rekordbox's database or as XML
- **THEN** neither the set nor a folder "01 Sets" is in the export

#### Scenario: Reserved name
- **WHEN** the user creates the genre "01 sets"
- **THEN** it is refused with "\"01 sets\" is a reserved name. Choose another one."

#### Scenario: Backed up
- **WHEN** Electronic is backed up to the NAS
- **THEN** the backup holds the set at `01 Sets/2024/2024-11-22 einstein.mp3`

### Requirement: Sets screen
The app SHALL have a screen "Sets" (`⌘8`) that lists the sets of Electronic grouped by year, newest first, each with date, name, event, style, who played, length and stars. A text filter SHALL search date, name, event, style, who played and the track lists.

#### Scenario: Find a set by a played track
- **GIVEN** the track list of one set has the line "12:30 Bicep - Glue"
- **WHEN** the user types "glue" into the filter
- **THEN** only that set is listed

#### Scenario: Nothing matches
- **WHEN** no set matches the filter
- **THEN** the screen says "No set matches the filter."

#### Scenario: No sets yet
- **WHEN** `01 Sets` is missing or has no audio files
- **THEN** the screen says "No sets yet. Add recordings with \"Add sets…\" or put them into 01 Sets in Finder.", on the phone "No sets yet. Add recordings on the Mac.", and creates no folder

#### Scenario: Commercial
- **WHEN** the user opens Sets while Commercial is active
- **THEN** the screen says "Sets are kept in Electronic." and offers "Switch to Electronic"

#### Scenario: Folder can't be read
- **WHEN** reading `01 Sets` fails, for example because the disk is not connected
- **THEN** the status bar says "Reading the sets failed: <reason>" and the sets are not shown as gone

### Requirement: Add sets
On the Mac, "Add sets…" SHALL copy the picked MP3 files into `01 Sets`, making the folder if it is missing. The originals SHALL only be read. A taken name SHALL get a number, and a copy SHALL appear under its name only once it is complete.

#### Scenario: From a recorder's card
- **WHEN** the user picks `ZOOM0004.MP3` on another disk
- **THEN** a copy is in `01 Sets`, listed under "To file", the original is unchanged, and the status bar says "Added 1 set."

#### Scenario: Name taken
- **GIVEN** `01 Sets/ZOOM0004.MP3` exists
- **WHEN** another `ZOOM0004.MP3` is added
- **THEN** it becomes `ZOOM0004 (1).MP3` and the existing file is unchanged

#### Scenario: Already in the library
- **WHEN** the user picks a file that is inside the Electronic folder
- **THEN** nothing is copied and the status bar says "<name> is already in this library."

#### Scenario: Still copying
- **WHEN** picked recordings are being copied
- **THEN** the button says "Adding…" and can't be used until they are done

#### Scenario: Copy fails
- **WHEN** the disk is full or the source disk is removed while copying
- **THEN** no partial file is listed, the other picked files are still added, and the status bar names the failed file with the reason

### Requirement: Suggested date and name
MP3s in `01 Sets` that are not in a folder named like a year SHALL be listed under "To file". For each, the app SHALL suggest the date and name: from the tags of a set filed before, else from the file name, reading a date with the day first unless it starts with a four-digit year. Without a date in the name it SHALL suggest the file's modification date and say so. Nothing SHALL be changed before the user saves.

#### Scenario: Date at the end
- **WHEN** `einstein - boulderroom after hours 22-11-24.MP3` is listed
- **THEN** the suggestion is 2024-11-22 and "einstein - boulderroom after hours"

#### Scenario: Name joined with a dash
- **WHEN** `Chill-20-08-23.MP3` is listed
- **THEN** the suggestion is 2023-08-20 and "Chill"

#### Scenario: Year first
- **WHEN** `2024-11-22 einstein.mp3` is listed
- **THEN** the suggestion is 2024-11-22 and "einstein"

#### Scenario: No date in the name
- **WHEN** `ZOOM0004.MP3`, last modified on 2025-03-02, is listed
- **THEN** the suggestion is 2025-03-02 and "ZOOM0004", with the note "Date taken from the file. Check it."

#### Scenario: Impossible date
- **WHEN** the file name has `45-13-24`
- **THEN** it is not read as a date and stays in the suggested name

### Requirement: File a set
Saving a set SHALL write its details into the MP3 and move it to `01 Sets/<year>/<date> <name>.mp3`, with "-" for characters a file name can't have. Date and name SHALL be required; event, style and who played SHALL be optional. Saving a filed set again SHALL rename it when date or name changed. All other tags, the stars and the audio SHALL stay unchanged. Filing SHALL be possible on the Mac only.

#### Scenario: Filed
- **WHEN** the user saves the suggestion for `einstein - boulderroom after hours 22-11-24.MP3` with the event "Boulderroom"
- **THEN** the set is at `01 Sets/2024/2024-11-22 einstein - boulderroom after hours.mp3`, is listed under 2024, and its tags hold name, date and event

#### Scenario: Date corrected later
- **WHEN** the user changes a filed set's date from 2024-11-22 to 2023-11-22 and saves
- **THEN** the file moves to `01 Sets/2023/2023-11-22 einstein - boulderroom after hours.mp3`

#### Scenario: Only details changed
- **WHEN** the user changes only the style and saves
- **THEN** the file keeps its place and name

#### Scenario: Another form is open
- **GIVEN** the user has typed a track list into the form of a filed set
- **WHEN** another set is saved
- **THEN** the open form and its text stay

#### Scenario: Incomplete
- **WHEN** the date or the name is empty
- **THEN** "Save" is disabled

#### Scenario: Filed on the phone
- **WHEN** a phone asks to save a set
- **THEN** it is refused and no file changes

### Requirement: Filing never loses a recording
Saving SHALL never replace another file. Until the changed file is complete, the original SHALL stay in place. If saving stops between writing the tags and moving the file, the recording SHALL be whole at its old place and still listed.

#### Scenario: Name taken
- **GIVEN** `01 Sets/2024/2024-11-22 einstein.mp3` exists
- **WHEN** another set is saved with the same date and name
- **THEN** neither file changes and the app says "2024-11-22 einstein.mp3 already exists. Choose another name."

#### Scenario: Still being copied
- **WHEN** the user saves a set under "To file" whose size is still growing
- **THEN** nothing is changed and the app says "This file is still being copied. Try again when it is done."

#### Scenario: Move fails
- **WHEN** the tags are written but the file can't be moved
- **THEN** the set stays under "To file" with the saved details as its suggestion, and the app says "The details are saved, but the file could not be moved: <reason>"

#### Scenario: File gone
- **WHEN** the file was removed in Finder before the user saves
- **THEN** the app says "Source file no longer exists." and reads the list again

### Requirement: Undo filing
`⌘Z` SHALL move a filed or renamed set back to its previous place and name. The saved details SHALL stay in the file.

#### Scenario: Undone
- **GIVEN** `Chill-20-08-23.MP3` was just filed with the style "Chill"
- **WHEN** the user presses `⌘Z`
- **THEN** the file is `01 Sets/Chill-20-08-23.MP3` again, listed under "To file" with the saved date, name and style as its suggestion

#### Scenario: Only details changed
- **WHEN** the user saved a set without a change of place or name and presses `⌘Z`
- **THEN** that save is not an undo step; the step before it is undone

### Requirement: Other formats
Audio files in `01 Sets` that are not MP3 SHALL be listed with the note "Only MP3 can be filed. Convert this file to MP3 first." They SHALL be playable where the device can play them, and SHALL offer neither filing nor stars.

#### Scenario: WAV recording
- **WHEN** `01 Sets/STE-001.wav` exists
- **THEN** it is listed under "To file" with that note, "Play" and "Delete" only

### Requirement: Track list
On the Mac the user SHALL be able to paste or type a set's track list, one track per line, optionally starting with its time as `m:ss` or `h:mm:ss`. It SHALL be saved in the MP3 exactly as entered. A line SHALL never be dropped because it can't be read; it is shown as plain text.

#### Scenario: Lines with times
- **WHEN** the user saves "0:00 Bicep - Glue" and "1:02:30 Marsh - Belle"
- **THEN** both are listed with artist, title and time, also after a restart and after the file was renamed

#### Scenario: Numbered or bracketed
- **WHEN** a line is "3. [12:30] Bicep - Glue"
- **THEN** it is read as Bicep, Glue at 12:30

#### Scenario: Long dash
- **WHEN** a line is "12:30 Bicep – Glue"
- **THEN** it is read as Bicep, Glue at 12:30

#### Scenario: Unknown track
- **WHEN** a line is "25:00 ID"
- **THEN** it is shown as "ID" at 25:00 without a library match

#### Scenario: Too long
- **WHEN** the text is longer than 100,000 characters
- **THEN** nothing is saved and the app says "The track list is too long."

### Requirement: Played tracks in the library
Each track list line with artist and title SHALL show the folder of the sorted Electronic track it matches, by the rules Get music uses, or "Not in library". On the Mac, "Save as playlist" SHALL make a playlist named after the set with the matched tracks in the order played.

#### Scenario: Match
- **GIVEN** `House/2017/Bicep - Glue (Original Mix).mp3` with these tags
- **WHEN** the track list has "Bicep - Glue"
- **THEN** the line shows "House/2017"

#### Scenario: Save as playlist
- **GIVEN** 2 of 3 lines match
- **WHEN** the user clicks "Save as playlist"
- **THEN** a playlist "2024-11-22 einstein" holds the 2 tracks in order and the status bar says "Saved 2 of 3 tracks as playlist 2024-11-22 einstein."

#### Scenario: Playlist exists
- **WHEN** a playlist of that name exists
- **THEN** it is not changed and the status bar says "A playlist named 2024-11-22 einstein already exists."

#### Scenario: No match
- **WHEN** no line matches
- **THEN** "Save as playlist" is disabled

### Requirement: Play a set
A set SHALL play in the now-playing bar and keep playing on other screens. After its end, playback SHALL stop. Clicking a track list line with a time SHALL play the set from there, and the line that is playing SHALL be marked.

#### Scenario: Jump to a track
- **GIVEN** the set is not playing
- **WHEN** the user clicks the line at 12:30
- **THEN** the set starts at 12:30 and that line is marked

#### Scenario: Next line reached
- **WHEN** playback passes the time of the next line
- **THEN** that line is marked instead

#### Scenario: Time past the end
- **WHEN** a line's time is later than the set's length
- **THEN** the line can't be clicked

#### Scenario: Waveform of a long set
- **GIVEN** the waveform of a set of several hours was drawn once
- **WHEN** the set is played again, also after a restart, a rating, new details or a new name
- **THEN** its waveform appears at once instead of being computed again

#### Scenario: Waveform can't be remembered
- **WHEN** the app can't read or write its remembered waveforms
- **THEN** the waveform is computed as before and the set plays

#### Scenario: Next set doesn't start
- **WHEN** a set ends
- **THEN** no other set starts by itself

### Requirement: Continue where I stopped
Each device SHALL remember how far each set was played and continue there, also after a restart. "Previous" in the bar SHALL start the set from the beginning. A set played to its last 30 seconds SHALL start from the beginning next time.

#### Scenario: Continue
- **GIVEN** the user stopped a set at 42:10 and restarted the app
- **WHEN** the Sets screen lists it
- **THEN** it shows "Continues at 42:10", and "Play" starts there, at most 5 seconds off

#### Scenario: From the start
- **WHEN** the user presses "Previous" after the set continued at 42:10
- **THEN** it plays from 0:00

#### Scenario: Finished
- **WHEN** a set has played to its end
- **THEN** it has no "Continues at" and starts from the beginning

#### Scenario: Renamed
- **WHEN** a set with a remembered position is saved under another name on that Mac
- **THEN** it still continues there

### Requirement: Rate and delete a set
The user SHALL be able to give a set 1 to 5 stars and clear them by clicking the current count. On the Mac, "Delete" SHALL move it to `_BACKUP_ORGANIZE/_TRASH`. `⌘Z` SHALL undo both.

#### Scenario: Rated
- **WHEN** the user clicks the fourth star
- **THEN** the file has 4 stars, its details and track list are unchanged, and `⌘Z` brings back the previous stars

#### Scenario: Deleted
- **WHEN** the user clicks "Delete" and then presses `⌘Z`
- **THEN** the set goes to the trash and comes back to its place with all details

### Requirement: Sets on the phone
A phone SHALL list and filter the sets of Electronic, play them, show their track lists with jumping, and rate them with undo. It SHALL NOT offer filing, editing, "Add sets…", "Save as playlist" or "Delete".

#### Scenario: Listen on the phone
- **WHEN** the user opens a set on the phone and taps the line at 12:30
- **THEN** it plays from 12:30 without loading the whole file first

#### Scenario: Rated on the phone
- **WHEN** the user rates a set on the phone
- **THEN** the Mac's Sets screen shows the stars, and "Undo" on the phone takes them back

#### Scenario: Not filed yet
- **WHEN** sets are waiting under "To file"
- **THEN** the phone lists them by file name and says "File sets on the Mac."
