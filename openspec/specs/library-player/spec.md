# library-player Specification

## Purpose

Lets the user listen to the sorted library like a music player: one track after another from a list, shuffled or in order, with covers, lock screen controls and a view of what was added last.

## Requirements

### Requirement: Play a list from a track
On Library, playing a track SHALL start a queue: that track, then the tracks after it in the list it was started from, in the order shown. A list is a genre card with its filters, Recently added, or a playlist. The queue SHALL stay as it was when it started, even if the list's filter changes later.

#### Scenario: Next track follows
- **GIVEN** the genre card Techno shows A, B and C
- **WHEN** the user plays A and A ends
- **THEN** B plays without a tap

#### Scenario: Filtered list
- **GIVEN** the Techno card's filter "acid" shows B and D of A, B, C and D
- **WHEN** the user plays B and B ends
- **THEN** D plays

#### Scenario: End of the list
- **WHEN** the last track of the queue ends
- **THEN** playback stops and the now-playing bar keeps that track, so play starts it again

#### Scenario: Filter changed while playing
- **GIVEN** a queue started from the Techno card with A, B and C
- **WHEN** the user types a filter that hides B and A ends
- **THEN** B plays

### Requirement: Now-playing bar
While a queue exists, a bar SHALL show the current track's cover, title and artist, its waveform with the played part, and buttons "Previous", "Play"/"Pause", "Next" and "Shuffle". Clicking or tapping the waveform SHALL play from that point. The bar SHALL stay, and playback SHALL go on, when the user switches screens within the same library.

#### Scenario: Switch screen
- **GIVEN** a track is playing from Library
- **WHEN** the user opens Unrated
- **THEN** the track keeps playing and the bar is still shown

#### Scenario: Previous
- **WHEN** the user presses "Previous" more than 3 seconds into a track
- **THEN** the track starts again; pressed within the first 3 seconds, the track before it plays

#### Scenario: Another player starts
- **WHEN** the user plays a track on Sort, Unrated or Duplicates while the queue plays
- **THEN** the queue pauses and its bar stays

#### Scenario: Switch library
- **WHEN** the user switches to the other library
- **THEN** playback stops and the bar is gone

### Requirement: Shuffle
"Shuffle" SHALL play the queue's remaining tracks in a random order, each once. Turning it off SHALL continue with the track after the current one in the list's order. The choice SHALL be remembered across restarts. "Shuffle all" at the top of Library SHALL start a shuffled queue of every track the filters show.

#### Scenario: Shuffled queue
- **GIVEN** a queue of 20 tracks with shuffle on
- **WHEN** all of them have played
- **THEN** each track played exactly once and playback stops

#### Scenario: Shuffle all
- **WHEN** the user picks the genre Techno at the top and taps "Shuffle all"
- **THEN** a random Techno track plays and the queue holds all Techno tracks

### Requirement: A track that can't be played
When a queued track is gone or can't be played, the player SHALL skip to the next track and say "Skipped <file name>: not in the library any more." or "Skipped <file name>: can't be played.". It SHALL stop after three skips in a row.

#### Scenario: Trashed while queued
- **GIVEN** B is queued after A
- **WHEN** B is trashed and A ends
- **THEN** the status says "Skipped B.mp3: not in the library any more." and C plays

#### Scenario: Mac can't be reached
- **WHEN** the phone loses the connection to the Mac during playback
- **THEN** the player tries again as on Sort and does not skip through the queue

### Requirement: Lock screen and media keys
The playing track's title, artist and cover SHALL be handed to the system, so the phone's lock screen and the Mac's Now Playing show them. Play, pause, next and previous from there SHALL control the queue.

#### Scenario: Next from the lock screen
- **GIVEN** the phone is locked while a queue plays
- **WHEN** the user taps next on the lock screen
- **THEN** the next track plays and the lock screen shows its title

#### Scenario: Media key on the Mac
- **WHEN** the user presses the play/pause key while the queue plays
- **THEN** it pauses

### Requirement: Cover art
A track's row, the now-playing bar and the lock screen SHALL show the picture embedded in the MP3. A track without one SHALL show a neutral placeholder, without an error. Covers SHALL be loaded only for rows on screen.

#### Scenario: No cover
- **WHEN** a track without an embedded picture is shown
- **THEN** its row shows the placeholder and no message

#### Scenario: Broken picture
- **WHEN** a track's embedded picture can't be read
- **THEN** the placeholder is shown and the track still plays

### Requirement: Recently added
Library SHALL offer the view "Recently added", listing the 100 sorted tracks of the active library whose files are newest, newest first, with the same row actions as a genre card. The text filter at the top SHALL apply to it.

#### Scenario: New track
- **WHEN** a track is sorted into Techno/2024 and the user opens "Recently added"
- **THEN** it is listed among the first, with its genre

#### Scenario: Empty library
- **WHEN** the library has no sorted MP3
- **THEN** the view says "No sorted MP3s in the library yet."

### Requirement: Library views
Library SHALL switch between "By genre", "Recently added" and "Playlists" at the top. Rows on Library SHALL have a play button and no player of their own. Duplicates and Unrated SHALL keep their row players.

#### Scenario: Open a view
- **WHEN** the user picks "Playlists"
- **THEN** the playlists of the active library are listed and the genre cards are hidden

#### Scenario: Unrated unchanged
- **WHEN** the user plays a track on Unrated
- **THEN** it plays in its row with its waveform, as before
