# phone-app Specification

## Purpose

Lets the user work with both libraries from a phone's browser on the app's own screens, fitted to a small touch screen, while files and tools stay on the Mac.

## Requirements

### Requirement: Screens on the phone
The phone SHALL offer Sort, Library, Unrated, Duplicates, Add vinyl, Get music and Sets for both libraries and open with Sort. It SHALL show how many tracks are left to sort, rate and resolve.

#### Scenario: Change the screen
- **WHEN** the user taps "Library" in the bar at the bottom
- **THEN** the Library screen of the shown library opens

#### Scenario: Less used screens
- **WHEN** the user taps "More"
- **THEN** "Duplicates", "Add vinyl", "Get music" and "Sets" are offered

#### Scenario: Switch the library
- **WHEN** the user switches from Electronic to Commercial
- **THEN** the same screen shows Commercial, and the library open on the Mac stays as it is

#### Scenario: Only on the Mac
- **WHEN** the user looks for Vinyls, stickers, exports, backup or Settings on the phone
- **THEN** they are not offered

### Requirement: Usable on a small touch screen
Every offered screen SHALL be usable at a width of 375 px without scrolling sideways and without a keyboard or hovering. Buttons SHALL be at least 44 px high. Light and dark SHALL follow the phone.

#### Scenario: Narrow screen
- **WHEN** a screen is opened on a phone 375 px wide
- **THEN** all its texts and buttons can be reached by scrolling down only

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

### Requirement: Unrated and Duplicates on the phone
The phone SHALL let the user rate tracks without stars, move them back to sorting, and resolve duplicates by the rules of the Mac.

#### Scenario: Keep a copy
- **WHEN** the user keeps the copy in Techno/2021 of a duplicate
- **THEN** the other copies are in the trash and the next duplicate is shown

#### Scenario: Already resolved on the Mac
- **WHEN** the user keeps a copy of a duplicate that was resolved on the Mac meanwhile
- **THEN** no file is changed and the phone says "Duplicates have changed. Check the list and try again."

### Requirement: Get music on the phone
Get music SHALL work as on the Mac: load a Spotify playlist, mark the tracks the library has and open the shops' pages in the phone's browser.

#### Scenario: Shop link
- **WHEN** the user taps "Search Beatport"
- **THEN** the search opens in the phone's browser and the playlist is still loaded on return

### Requirement: Send files from the phone
"Add files…" on the phone SHALL copy the picked audio files into the active library's incoming folder on the Mac, one after the other, and show the progress. It SHALL NOT overwrite a file or list an incomplete one as a track.

#### Scenario: File sent
- **WHEN** the user picks two MP3s
- **THEN** both are in the incoming folder and listed on Sort

#### Scenario: Name taken
- **WHEN** the incoming folder has a file of the same name
- **THEN** both are kept, the new one with a number (`x (1).mp3`)

#### Scenario: Connection drops
- **WHEN** the connection drops in the middle of a file
- **THEN** nothing of it is in the incoming folder, files sent before stay, and the phone names the file that failed

#### Scenario: Not an audio file
- **WHEN** the user picks a ZIP or PDF
- **THEN** it is refused with "x.zip: not an audio file" and the others are still sent

#### Scenario: Too large
- **WHEN** a file is larger than 1 GB
- **THEN** it is refused with "x.wav: larger than 1 GB"

### Requirement: Add vinyl on the phone
The phone SHALL let the user search Discogs, create and edit drafts, find, preview, record and cut each track's snippet, and finish the record into the Mac's incoming folder.

#### Scenario: Finish
- **WHEN** the user finishes a complete draft
- **THEN** its MP3s are in the incoming folder on the Mac and the draft is gone

#### Scenario: No Discogs token
- **WHEN** no token is saved
- **THEN** the phone says "Enter the Discogs token on the Mac under Add vinyl." and offers no field for it

#### Scenario: Cut by touch
- **WHEN** the user drags over the waveform of a 30-minute recording
- **THEN** the part is selected, can be played and saved, and the phone did not have to load the whole recording first

### Requirement: Record from the phone
A recording started on the phone SHALL use an audio input of the Mac, show level and length, and go on when the phone is locked or loses the connection. It SHALL stop by itself after 60 minutes and keep the audio.

#### Scenario: Phone locked
- **WHEN** the phone is locked during a recording and the user comes back
- **THEN** the recording is still running and the phone offers "Stop"

#### Scenario: Recording under way
- **WHEN** a recording runs and another is started on the Mac or a phone
- **THEN** the second one is refused with "Already recording."

#### Scenario: App quit
- **WHEN** Cratekeeper is quit during a recording
- **THEN** the recording ends, and the draft keeps the snippets it had

### Requirement: Vinyl offers and prices on the phone
Get music on the phone SHALL show the same vinyls and prices as on the Mac. The Mac SHALL do the lookups, and the Discogs token SHALL never reach the phone.

#### Scenario: Offers from Germany
- **WHEN** the user taps "Vinyl in Germany"
- **THEN** the offers open in the phone's browser and the playlist is still loaded on return

#### Scenario: No Discogs token
- **WHEN** no Discogs token is saved on the Mac
- **THEN** the phone says "Enter the Discogs token on the Mac under Add vinyl to see vinyls and their prices." and offers no field for it

#### Scenario: Address that is not on Bandcamp
- **WHEN** a paired phone asks for the price of a page that is not an `https` page on `bandcamp.com`
- **THEN** the Mac refuses and requests nothing
