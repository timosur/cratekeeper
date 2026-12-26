# phone-access Specification

## Purpose

Lets the user sort incoming tracks from a phone's browser while the library stays on the Mac, and keeps everyone else on the network out.

## Requirements

### Requirement: Turn phone access on and off
Settings SHALL have a "Phone" card that turns phone access on and off for both libraries. It SHALL be on until the user turns it off, and the choice SHALL be remembered. While it is off, the app SHALL NOT accept network connections.

#### Scenario: First start
- **WHEN** the app is started and the user has never changed the setting
- **THEN** phone access is on, and no phone is paired

#### Scenario: Stays off
- **WHEN** the user turned phone access off and starts the app again
- **THEN** it is off

#### Scenario: Turned on
- **WHEN** the user clicks "Turn on"
- **THEN** the card shows the address to open on the phone, such as `http://192.168.1.20:4710`, and "Works while Cratekeeper is open and the Mac is awake."

#### Scenario: VPN on the Mac
- **WHEN** a VPN tunnel is the Mac's default route
- **THEN** the card shows the Mac's Wi-Fi or cable address, not the tunnel's

#### Scenario: App restarted
- **WHEN** phone access was on and the app is started again
- **THEN** it is on again at the same port, and paired phones still have access

#### Scenario: Turned off
- **WHEN** the user clicks "Turn off"
- **THEN** new requests from the phone get no answer, and a file change that is already running is finished

#### Scenario: Port in use
- **WHEN** another program uses the port
- **THEN** phone access stays off and the card says "Port 4710 is used by another program. Quit it and turn phone access on again."

### Requirement: Pair a phone
A phone SHALL get access only by entering a six-digit code that the Mac shows after a click on "Pair a phone" or hands out in the shell. A code SHALL work once, for 5 minutes, and SHALL stop working after 5 wrong entries.

#### Scenario: Right code
- **WHEN** the user enters the shown code on the phone
- **THEN** the phone shows the incoming tracks, and the Mac hides the code and says "Phone paired."

#### Scenario: Wrong code
- **WHEN** a wrong code is entered
- **THEN** the phone says "Wrong code." and gets no access

#### Scenario: Code no longer valid
- **WHEN** a code is entered that was used, is older than 5 minutes or had 5 wrong entries, or when no code is shown on the Mac
- **THEN** the phone says "This code is no longer valid. Click Pair a phone on the Mac for a new one."

### Requirement: Pairing code in the shell
While phone access is on, the Mac user who runs the app SHALL be able to get a new pairing code in the shell. Other users and the network SHALL NOT. The code SHALL follow the same rules as one from "Pair a phone" and replace the one before.

#### Scenario: Code asked for
- **WHEN** the user runs the command from `docs/guide.md`
- **THEN** it prints a six-digit code that pairs a phone, and the Phone card shows the same code

#### Scenario: Phone access off
- **WHEN** phone access is off or the app is closed
- **THEN** the command prints no code

### Requirement: Remove paired phones
The Phone card SHALL show how many phones are paired and SHALL offer "Unpair all", which takes effect at once.

#### Scenario: Unpaired
- **WHEN** the user clicks "Unpair all" while a phone has the page open
- **THEN** the phone's next request is refused and it shows the pairing screen

### Requirement: Only paired phones on private networks
Without pairing, the app SHALL give out only the empty page and the pairing form: no track names, audio or changes. Requests from public internet addresses SHALL be refused, also from a paired phone.

#### Scenario: Not paired
- **WHEN** a device that is not paired asks for tracks, audio or drafts, or sends a change or a file
- **THEN** it is refused, no file changes and nothing is written to the disk

#### Scenario: Public address
- **WHEN** a request comes from a public internet address, for example because the port was forwarded
- **THEN** it is refused

### Requirement: List incoming tracks
The phone SHALL show the incoming tracks of the chosen library one at a time with title, artist and file name, how many there are, and buttons for the previous and next one. A list of all of them SHALL open on request, with search and the sort order of the Mac. It SHALL switch between Electronic and Commercial.

#### Scenario: Nothing to sort
- **WHEN** the incoming folder is empty
- **THEN** the phone says "Nothing to sort."

#### Scenario: Pick from the list
- **WHEN** the user opens the list, searches and taps a track
- **THEN** the list closes and that track is shown

#### Scenario: Library not available
- **WHEN** the library's folder is missing, for example because its disk is not connected
- **THEN** the phone says "The Commercial folder was not found. Connect its disk or choose the folder on the Mac." with the name of that library, and the other library still works

#### Scenario: Returning to the page
- **WHEN** the phone is unlocked or the page comes back to the front
- **THEN** the list is read again, and the shown track stays if it is still there

#### Scenario: Folder chosen on the Mac
- **WHEN** the user opens another folder for a library on the Mac
- **THEN** the phone works with that folder from its next request on

### Requirement: Listen on the phone
The phone SHALL play the shown track and let the user jump to any position without loading the whole file first.

#### Scenario: Jump
- **WHEN** the user drags the position to the middle of a track
- **THEN** playback goes on from there

#### Scenario: Format not supported
- **WHEN** the phone can't play the file's format
- **THEN** it says "This file can't be played on the phone." and the track can still be sorted

#### Scenario: Audio stops loading
- **WHEN** the connection drops while a track plays and the Mac can be reached again
- **THEN** the track is loaded again once and goes on from the same place; if that fails too, the phone says "The audio stopped loading." and offers "Reload audio"

### Requirement: Rate on the phone
The phone SHALL save 1 to 5 stars into an MP3 and clear them with a tap on the current star count. Other formats SHALL have no rating.

#### Scenario: Rated
- **WHEN** the user taps the fourth star of an MP3
- **THEN** the file has 4 stars and its other tags are unchanged

### Requirement: Sort on the phone
A tap on a genre SHALL move the shown track into it and show the next track. The rules of the Mac SHALL apply: an MP3 needs a rating, and Electronic needs a four-digit year, taken from the tag, looked up or typed.

#### Scenario: Electronic
- **WHEN** a rated track with the year 2021 is moved to Techno
- **THEN** it is in `Techno/2021` and the phone shows the next track

#### Scenario: Commercial
- **WHEN** a rated track is moved to Pop
- **THEN** it is in `Pop`, and no year was asked for

#### Scenario: Year or rating missing
- **WHEN** a track still needs a year or a rating
- **THEN** the genres are disabled and the phone says "Enter a four-digit year first." or "Rate the track first."

#### Scenario: Name taken
- **WHEN** the target folder has a file of that name
- **THEN** nothing is moved, and the phone offers "Keep both", which adds a number (`x (1).mp3`), and "Cancel"

#### Scenario: Look up the year
- **WHEN** the user taps "Find" for a track without a year
- **THEN** the matches found by the Mac are offered, and a tap on one fills in its year

#### Scenario: New genre
- **WHEN** the user creates the genre "Dub Techno"
- **THEN** the folder exists in the shown library and the genre is offered on the phone and, after its next read, on the Mac

#### Scenario: To the other library
- **WHEN** the user taps "To Commercial"
- **THEN** the track is in Commercial's incoming folder, and the phone shows the next track

### Requirement: Trash on the phone
"Trash" SHALL move the shown track to `_BACKUP_ORGANIZE/_TRASH`. It SHALL NOT delete the file or replace one that is already there.

#### Scenario: Trashed
- **WHEN** the user taps "Trash"
- **THEN** the file is in the trash folder and the phone shows the next track

#### Scenario: Name taken in the trash
- **WHEN** the trash already has a file of that name
- **THEN** both files are there afterwards

### Requirement: Undo on the phone
"Undo" SHALL take back the last move, trash or rating made from a phone in the shown library, on whichever screen, step by step, while the app is running, also after the page was closed. Undo on the phone and on the Mac SHALL each revert only their own actions.

#### Scenario: Undo a move
- **WHEN** the user moved a track on the phone and taps "Undo"
- **THEN** the track is back in the incoming folder under its old name and is shown

#### Scenario: Undo a rating
- **WHEN** the user changed a track from 2 to 5 stars on the phone and taps "Undo"
- **THEN** the track has 2 stars

#### Scenario: Undo on a sorted track
- **WHEN** the user moved a track from Library back to sorting and taps "Undo"
- **THEN** the track is back in the genre folder it came from

#### Scenario: Undo a resolved duplicate
- **WHEN** the user kept one of three copies and taps "Undo" twice
- **THEN** both trashed copies are back in their folders

#### Scenario: Undo a move to the other library
- **WHEN** the user moved a track to Commercial and taps "Undo" in Electronic
- **THEN** the track is back in Electronic's incoming folder

#### Scenario: File has moved on
- **WHEN** the track is no longer where the phone put it
- **THEN** nothing is moved, the phone says "The track is no longer where it was moved to.", and the next "Undo" takes back the step before it

#### Scenario: Original place taken
- **WHEN** a file with the old name is at the original place again
- **THEN** neither file is changed, the phone says "Original path already exists. Undo aborted." and the step can be tried again

#### Scenario: Nothing to undo
- **WHEN** nothing was done from a phone in this library since the app was started
- **THEN** "Undo" is disabled

### Requirement: Failures on the phone lose nothing
A failed action SHALL leave the file where it was and say why. When the connection drops, the phone SHALL NOT repeat an action by itself. Once the Mac can be reached again, it SHALL say what became of the action, or that this is not known.

#### Scenario: Mac not reachable
- **WHEN** the Mac sleeps, the app is closed or the VPN is off
- **THEN** the phone says "Can't reach Cratekeeper. Check that the Mac is awake, the app is open and the VPN is on." and offers "Try again", which only reads the list again

#### Scenario: Connection drops during a move
- **WHEN** the connection drops after a move was sent
- **THEN** the file is either in the incoming folder or complete in the genre, and the list shows which once the Mac can be reached

#### Scenario: Result after a lost connection
- **WHEN** the phone is locked during a long action, such as finishing a vinyl, and unlocked afterwards
- **THEN** the phone shows its result, and the action ran once

#### Scenario: Result not known
- **WHEN** the app was restarted before the phone could read the result
- **THEN** the phone says "The connection was lost. Check the list before you try again." and reads the list again

#### Scenario: Track sorted on the Mac meanwhile
- **WHEN** the phone sorts a track that the Mac has already moved
- **THEN** nothing is moved, the phone says "Source file no longer exists." and reads the list again

### Requirement: The Mac follows the phone
A change made on the phone SHALL show on the Mac without a rescan by the user. Selection and playback on Sort SHALL stay unless the selected track itself has left.

#### Scenario: Another track sorted
- **WHEN** a track plays on the Mac's Sort screen and the phone moves a different one
- **THEN** the moved track leaves the list, and selection and playback go on

#### Scenario: Selected track sorted
- **WHEN** the phone moves the track that is selected on the Mac
- **THEN** the next track is selected

#### Scenario: Other library open
- **WHEN** the phone changes the library that is not open on the Mac
- **THEN** the open one stays as it is, and the change shows after switching

#### Scenario: Sorted track changed
- **WHEN** the phone rates a track on Library or resolves a duplicate in the library that is open on the Mac
- **THEN** Library, Unrated and Duplicates on the Mac show the new state

#### Scenario: Draft changed
- **WHEN** the phone creates, changes, finishes or deletes a draft while Add vinyl is open on the Mac
- **THEN** the Mac's list of drafts is read again, and text being typed on the Mac stays

### Requirement: Only files of the two libraries
A phone SHALL reach only audio files listed in the incoming folder, a genre folder or a vinyl draft of the two libraries or in `01 Sets` of Electronic, and only through the actions its screens offer. It SHALL NOT learn where the libraries are on the Mac.

#### Scenario: Path outside the library
- **WHEN** a request names a file outside these folders, through `..`, an absolute path or a link to a file
- **THEN** it is refused with "This track is not in the library." and no file is read or changed

#### Scenario: Linked genre folder
- **WHEN** a genre folder is a link to a folder on another disk
- **THEN** its tracks can be played and changed as on the Mac

#### Scenario: Unknown genre
- **WHEN** a move names a genre that is not a genre folder of the library, such as `../Other`
- **THEN** it is refused with "This genre no longer exists." and no folder is created

#### Scenario: Action kept to the Mac
- **WHEN** a paired phone asks for an export, a backup, another library folder, the Discogs token, a new pairing code or overwriting a file
- **THEN** it is refused and nothing changes

#### Scenario: Draft with a foreign address
- **WHEN** a phone saves a draft with another cover address or record ID than the Mac has
- **THEN** the Mac keeps its own and requests nothing from the sent address

#### Scenario: Set
- **WHEN** a phone asks to play or rate `01 Sets/2024/2024-11-22 einstein.mp3` of Electronic
- **THEN** it is allowed, while moving, trashing or saving the details of that file is refused and nothing changes

#### Scenario: Link in the sets folder
- **WHEN** a path below `01 Sets` leads out of it through `..` or a link
- **THEN** it is refused with "This track is not in the library."
