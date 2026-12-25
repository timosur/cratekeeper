# Spec Delta

## MODIFIED Requirements

### Requirement: Library on the phone
The phone SHALL list the sorted MP3s, searchable as on the Mac, and let the user play, rate, trash and move a track back to sorting. It SHALL play a list one track after another with the now-playing bar, show covers, offer Recently added, and show, play and edit the library's playlists as on the Mac.

#### Scenario: Look a track up
- **WHEN** the user types part of an artist or title
- **THEN** the matching tracks are listed with genre, stars and, in Electronic, year

#### Scenario: Large library
- **WHEN** the library has 10,000 tracks
- **THEN** the list can be scrolled and searched without the page being reloaded by the phone

#### Scenario: Track gone meanwhile
- **WHEN** the user rates a track that was moved on the Mac
- **THEN** no file is changed, the phone says "Source file no longer exists." and reads the list again

#### Scenario: Plays on with the screen locked
- **GIVEN** a playlist plays on the phone
- **WHEN** the phone is locked and the current track ends
- **THEN** the next track plays

#### Scenario: Away from home over VPN
- **GIVEN** the phone is connected to the home network through a VPN that gives it a private address
- **WHEN** the user opens the Mac's address and plays a playlist
- **THEN** it plays as on the home network

#### Scenario: Edit a playlist on the phone
- **WHEN** the user adds a track to "Car" on the phone
- **THEN** the Mac lists it in "Car" the next time it reads the playlists

#### Scenario: No SD card on the phone
- **WHEN** the user looks for "Sync to SD card…" on the phone
- **THEN** it is not offered
