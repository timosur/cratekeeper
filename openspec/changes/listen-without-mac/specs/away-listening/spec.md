# Spec Delta

## Purpose

Lets the user play the backed-up libraries on a phone while the Mac is off, over the home network or VPN, and keep parts of them on the phone to play without a connection.

## ADDED Requirements

### Requirement: Play the library while the Mac is off
The listening page SHALL show both libraries as of their last backup and play them without the Mac, with the Library screen's three views, filters, covers, stars, queue player and lock screen controls. It SHALL say "As of <date and time>." for the library shown.

#### Scenario: Mac is off
- **GIVEN** both libraries were backed up and the Mac is off
- **WHEN** the user opens the page over the VPN and plays a track in Electronic
- **THEN** the track plays and the rest of its list follows

#### Scenario: Commercial
- **WHEN** the user switches to Commercial
- **THEN** its genres are listed without years

#### Scenario: Never backed up
- **WHEN** the user opens a library that has no backup
- **THEN** the page says "Commercial has no backup yet. Back it up on the Mac."

#### Scenario: Track moved since the page was opened
- **WHEN** the queue reaches a track that is no longer at its place in the backup
- **THEN** the page says "Skipped <file>: not in the library any more." and the next track plays

#### Scenario: Seek
- **WHEN** the user taps the middle of the bar of a streamed track
- **THEN** it plays from there without loading the whole file first

#### Scenario: Accents in a name
- **WHEN** the user plays `Muyè.mp3`, whichever way the Mac and the NAS store the "è"
- **THEN** it plays, and a playlist that holds it lists it normally

### Requirement: Progress without a waveform
On the listening page the now-playing bar SHALL show how far the track has played as a plain progress bar instead of its waveform. Tapping it SHALL play from that point.

#### Scenario: Track playing
- **WHEN** a track is half played
- **THEN** the bar is filled to the middle, without a waveform and without a message

### Requirement: Recently added and playlists as on the Mac
"Recently added" SHALL list the tracks in the order of the date they were added on the Mac, not the date they were backed up. "Playlists" SHALL list the playlists of the library as of the last backup, in their order.

#### Scenario: Backed up in one go
- **GIVEN** A was added on the Mac after B, and both were first backed up together
- **WHEN** the user opens "Recently added"
- **THEN** A is above B

#### Scenario: Playlist made on the Mac
- **GIVEN** the user made the playlist "Car" and the library was backed up since
- **WHEN** the user opens "Playlists" on the listening page
- **THEN** "Car" is listed with its tracks in their order

### Requirement: Nothing can be changed
The listening page SHALL offer no action that changes the library or a playlist, and the server SHALL accept only reading. It SHALL hand out only the page, the index, the playlists and the MP3s of the libraries.

#### Scenario: No actions
- **WHEN** the user opens any view
- **THEN** there is no "Delete", "Back to sorting", "Add to playlist", "New playlist", "Rename", "Up", "Down" or "Remove", and tapping the stars does nothing

#### Scenario: Other files of the backup
- **WHEN** a device asks the server for `rekordbox.xml`, a file in `_BACKUP_ORGANIZE`, `_VINYL` or `_Cratekeeper/Electronic/Removed`, or a path with `..`
- **THEN** it answers 404

#### Scenario: Writing
- **WHEN** a device sends the server a PUT, POST or DELETE
- **THEN** it is refused and no file changes

### Requirement: Keep lists on the phone
A genre card, Recently added and each playlist SHALL have the button "Keep on this phone" with the size of what is still to load. The page SHALL then load its tracks one after the other and show "<n> of <m> on this phone". A track SHALL count as kept only once it is complete. "Remove from this phone" SHALL free the tracks that no other kept list holds.

#### Scenario: Keep a playlist
- **WHEN** the user taps "Keep on this phone" on "Car" with 12 tracks
- **THEN** the card counts up to "12 of 12 on this phone"

#### Scenario: Filter active
- **GIVEN** the Techno card's filter shows 3 of its 40 tracks
- **WHEN** the user taps "Keep on this phone" on it
- **THEN** all 40 are kept, and the size on the button was that of all 40

#### Scenario: Locked or closed while loading
- **GIVEN** 5 of 12 tracks are loaded
- **WHEN** the phone is locked or the page closed, and later opened again with a connection
- **THEN** the 5 are still there and the other 7 are loaded

#### Scenario: Incomplete track
- **WHEN** the connection drops in the middle of a track
- **THEN** nothing of that track is kept and it is loaded again later

#### Scenario: Phone is full
- **WHEN** the phone has no room for the next track
- **THEN** loading stops, what is loaded stays, and the page says "No room left on this phone. <n> of <m> tracks are on it."

#### Scenario: Track in two kept lists
- **GIVEN** "Car" and Techno are kept and both hold a.mp3
- **WHEN** the user removes Techno from the phone
- **THEN** a.mp3 stays and still plays without a connection

### Requirement: Play without a connection
Without a connection to the server the page SHALL open, say "No connection. Showing what is on this phone." and list and play only the tracks kept on the phone, in all three views. Once the server answers again, on opening the page or on "Try again", it SHALL show everything.

#### Scenario: No VPN in the car
- **GIVEN** "Car" is kept on the phone
- **WHEN** the user opens the page from the home screen without VPN and plays "Car"
- **THEN** its tracks play one after the other, with covers

#### Scenario: Slow connection
- **WHEN** the server starts to answer within 5 seconds and the index takes 20 seconds to arrive
- **THEN** the page waits for it and doesn't say that there is no connection

#### Scenario: Partly kept playlist
- **GIVEN** 5 of the 12 tracks of "Car" are on the phone
- **WHEN** the user opens "Car" without a connection
- **THEN** the 5 are listed and none is shown as "Not in the library any more"

#### Scenario: Nothing kept
- **WHEN** the user opens the page without a connection and nothing is kept
- **THEN** it says "No connection, and nothing is kept on this phone yet. Turn on the VPN and try again." with "Try again"

### Requirement: Kept lists follow the library
When the page is opened with a connection, it SHALL load tracks that joined a kept list or changed since, and remove those that left it. A changed track SHALL stay playable until its new version is complete. The page SHALL remove nothing while the server can't be reached or its index can't be read.

#### Scenario: Track added to a kept playlist
- **GIVEN** "Car" is kept and a track was added to it on the Mac and backed up
- **WHEN** the user opens the page with a connection
- **THEN** the new track is loaded without a tap

#### Scenario: Playlist deleted on the Mac
- **GIVEN** "Car" is kept
- **WHEN** it was deleted on the Mac and the page is opened with a connection
- **THEN** the tracks that no other kept list holds are removed from the phone

#### Scenario: Server answers with an error
- **WHEN** the index can't be read, because the NAS is off for example
- **THEN** every kept track stays and plays

#### Scenario: Phone cleared its storage
- **WHEN** the phone's system has removed kept tracks
- **THEN** the card shows how many are left and they are loaded again with a connection
