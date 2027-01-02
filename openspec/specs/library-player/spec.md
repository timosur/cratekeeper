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
While a queue exists, a bar SHALL show the current track's cover, title and artist, its waveform with the played part, and buttons "Previous", "Play"/"Pause", "Next" and "Shuffle", on the Mac also "Auto mix". Clicking or tapping the waveform SHALL play from that point. The bar SHALL stay, and playback SHALL go on, when the user switches screens within the same library.

The bar SHALL hide when another player starts, and when the user presses its "Hide bar" button, which leaves playback as it is. A hidden bar SHALL show again when the queue is started or played again, or when Library is opened.

#### Scenario: Hide the bar
- **GIVEN** a track is playing from Library
- **WHEN** the user presses "Hide bar"
- **THEN** the bar is gone, also for the tracks that follow, and the queue keeps playing

#### Scenario: Back to Library
- **GIVEN** the bar is hidden and the queue still exists
- **WHEN** the user opens Library from another screen
- **THEN** the bar is shown

#### Scenario: Switch screen
- **GIVEN** a track is playing from Library
- **WHEN** the user opens Unrated
- **THEN** the track keeps playing and the bar is still shown

#### Scenario: Previous
- **WHEN** the user presses "Previous" more than 3 seconds into a track
- **THEN** the track starts again; pressed within the first 3 seconds, the track before it plays

#### Scenario: Another player starts
- **WHEN** the user plays a track on Sort, Unrated or Duplicates while the queue plays
- **THEN** the queue pauses and its bar hides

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

#### Scenario: Media key while Sort plays
- **WHEN** the user presses the play/pause key while the Sort screen's preview plays
- **THEN** the preview pauses, and pressing it again resumes it; the queue is not started or stopped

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

### Requirement: Auto mix
"Auto mix" in the now-playing bar SHALL switch between blending each track of the queue into the next and playing them one after another. It SHALL be offered on the Mac only. It SHALL be off until the user turns it on, and the choice SHALL be remembered across restarts. It SHALL NOT change the order of the queue. A blend SHALL happen only when a track reaches its end by itself, and a track shorter than 60 seconds or longer than 15 minutes SHALL be neither blended out nor in.

#### Scenario: Turned on while playing
- **GIVEN** A plays and B follows
- **WHEN** the user presses "Auto mix" before A's blend would start
- **THEN** the button shows as pressed, A plays on from the same place and blends into B at its end

#### Scenario: Off
- **GIVEN** "Auto mix" is off
- **WHEN** A ends
- **THEN** B starts from its beginning after A has ended, at its own tempo

#### Scenario: Remembered
- **GIVEN** the user turned "Auto mix" on
- **WHEN** the app is restarted and a queue is started
- **THEN** "Auto mix" is on

#### Scenario: Order stays
- **GIVEN** a shuffled queue whose next tracks are B and C, and C fits A's tempo better
- **WHEN** A reaches its end with "Auto mix" on
- **THEN** A blends into B

#### Scenario: Short track
- **GIVEN** B is 40 seconds long
- **WHEN** A reaches its end with "Auto mix" on
- **THEN** A plays to its end and B starts after it

#### Scenario: Long recording
- **GIVEN** B is a 70-minute DJ set
- **WHEN** A reaches its end with "Auto mix" on
- **THEN** A plays to its end and B starts after it

#### Scenario: On the phone
- **WHEN** a queue plays on the phone
- **THEN** the bar has no "Auto mix" button and tracks follow one another as before

#### Scenario: Last track
- **WHEN** the last track of the queue plays with "Auto mix" on
- **THEN** it plays to its end without fading and playback stops

### Requirement: Beatmatched blend
When rekordbox's beat grids of both tracks are known and steady, and the next track needs at most 6 % of tempo change, the player SHALL bring the next track to the tempo the playing one is heard at, its pitch moving with it, and start the blend on the first beat of a bar in both. The blend SHALL last 64, 32 or 16 beats, the longest that is not longer than the playing track's outro and the next track's intro as rekordbox's phrase analysis marks them. When they are not known for both tracks, it SHALL last 32 beats if that is at most 8 % of the shorter track and not longer than an outro or intro that is known, else 16. It SHALL last fewer beats, down to 8, when the longer ones don't fit: too little of the playing track is left, or a grid is steady only for the shorter stretch. It SHALL start with the playing track's outro when that is at least as long as the blend, or, when playback is already past that point, at the next multiple of 16 beats into the outro (8 for a blend of 8) that leaves room for it. Without such an outro it SHALL use the last bars of the playing track that leave room for it. The next track SHALL keep that tempo until its own blend or end.

#### Scenario: Tempos close together
- **GIVEN** A at 126 BPM and B at 128 BPM, both analysed in rekordbox without phrases and 3 minutes long
- **WHEN** A reaches its last 16 beats that start on a bar
- **THEN** B fades in at 126 BPM with its first beat of a bar on A's, while A fades out over 16 beats

#### Scenario: Only a short blend fits
- **GIVEN** both grids fit at 126 BPM, and B's grid is steady for its first 8 beats but not for 16
- **WHEN** A reaches its last 8 beats that start on a bar
- **THEN** they blend on the beat over 8 beats

#### Scenario: Several in a row
- **GIVEN** B at 128 BPM plays at 126 BPM after a blend, and C has 130 BPM
- **WHEN** B blends into C
- **THEN** C plays at 126 BPM

#### Scenario: Started by the user
- **GIVEN** B plays at a changed tempo after a blend
- **WHEN** the user presses "Next", "Previous" or plays another track
- **THEN** that track plays at its own tempo

#### Scenario: Long outro and intro
- **GIVEN** A has an outro of 64 beats and B an intro of 32
- **WHEN** A reaches its outro
- **THEN** they blend over 32 beats

#### Scenario: Both very long
- **GIVEN** A has an outro of 100 beats and B an intro of 128
- **WHEN** A reaches its outro
- **THEN** they blend over 64 beats, and the rest of A's outro isn't heard

#### Scenario: Seeked into the outro
- **GIVEN** A has an outro of 100 beats and B an intro of 128
- **WHEN** the user clicks the waveform just after the outro's first beat
- **THEN** they blend over 64 beats from 16 beats into the outro

#### Scenario: No outro
- **GIVEN** both tracks have phrases, but A has no outro
- **WHEN** A reaches its last 16 beats that start on a bar
- **THEN** they blend over 16 beats, however long the tracks are

#### Scenario: Phrases not known
- **GIVEN** A and B are 6 minutes long at 126 BPM and rekordbox has no phrases for B
- **WHEN** A reaches its last 32 beats that start on a bar
- **THEN** they blend over 32 beats

### Requirement: Plain crossfade
When a beatmatched blend isn't possible, the player SHALL fade 8 seconds of the playing track into the first 8 seconds of the next one, which plays at its own tempo. The fade SHALL start with the playing track's outro when rekordbox marks one that is still ahead and at least 8 seconds before the end, else 8 seconds before the end. It SHALL NOT show a message for a track that rekordbox hasn't analysed. When rekordbox's library can't be read at all, it SHALL say so once per queue.

#### Scenario: Not analysed
- **GIVEN** neither A nor B has a beat grid in rekordbox
- **WHEN** A has 8 seconds left
- **THEN** A fades out and B fades in over 8 seconds, and no message is shown

#### Scenario: Crossfade at the outro
- **GIVEN** A has an outro of 64 beats in rekordbox, and B has no beat grid
- **WHEN** A reaches its outro
- **THEN** A fades out and B fades in over 8 seconds

#### Scenario: Tempos too far apart
- **GIVEN** A is heard at 126 BPM and B has 140 BPM, and A has no outro
- **WHEN** A has 8 seconds left
- **THEN** they crossfade over 8 seconds and B plays at 140 BPM

#### Scenario: Unsteady tempo
- **GIVEN** B's beat grid changes tempo within its first 8 beats, and A has no outro
- **WHEN** A has 8 seconds left
- **THEN** they crossfade over 8 seconds

#### Scenario: Seeked past the start of the blend
- **WHEN** the user clicks the waveform 2 seconds before A's end, where neither 8 beats nor 8 seconds are left
- **THEN** A plays to its end and B starts after it

#### Scenario: rekordbox's library can't be read
- **GIVEN** rekordbox is not installed
- **WHEN** several tracks of a queue play with "Auto mix" on
- **THEN** they crossfade, and the status says once "Auto mix can't read rekordbox's beat grids, so tracks are only crossfaded."

#### Scenario: rekordbox is running
- **GIVEN** rekordbox is open
- **WHEN** A and B are blended
- **THEN** their beat grids are used, and no file of rekordbox and no music file is changed

### Requirement: Controls during a blend
From the start of a blend the bar, the lock screen and the rows on Library SHALL show the incoming track as the current one, and every control SHALL act on it. Any control that changes what plays SHALL end the outgoing track at once.

#### Scenario: Pause
- **WHEN** the user presses "Pause" during a blend from A to B
- **THEN** both go silent, and "Play" continues B alone at full volume

#### Scenario: Next
- **GIVEN** the queue A, B, C
- **WHEN** the user presses "Next" during the blend from A to B
- **THEN** A and B stop and C starts

#### Scenario: Previous
- **WHEN** the user presses "Previous" within the first 3 seconds of the blend from A to B
- **THEN** A starts again from its beginning; later, B starts again from its beginning

#### Scenario: Seek
- **WHEN** the user clicks the waveform during the blend from A to B
- **THEN** A stops and B plays from that point at full volume

#### Scenario: Turned off
- **WHEN** the user turns "Auto mix" off during the blend from A to B
- **THEN** A stops and B plays on at full volume

#### Scenario: Another player or library
- **WHEN** the user plays a track on Unrated, or switches the library, during a blend
- **THEN** both tracks of the blend stop

### Requirement: A next track that can't be blended in
Auto mix SHALL never cut the playing track short for a track that isn't ready. When the next track is gone, can't be decoded or hasn't loaded by the start of the blend, the playing track SHALL play to its end and the player SHALL go on as without auto mix. A track that plays without auto mix SHALL also play with it.

#### Scenario: Trashed while queued
- **GIVEN** the queue A, B, C with "Auto mix" on
- **WHEN** B is trashed while A plays
- **THEN** A plays to its end, the status says "Skipped B.mp3: not in the library any more." and C plays

#### Scenario: Queue changed after loading
- **GIVEN** B is loaded for the blend
- **WHEN** the user turns "Shuffle" on and C now follows A
- **THEN** A blends into C

#### Scenario: Can't be decoded
- **GIVEN** B can't be decoded for blending, but plays without auto mix
- **WHEN** A ends
- **THEN** B plays from its beginning, and no message is shown

#### Scenario: Not loaded in time
- **GIVEN** B is still loading when the blend should start
- **WHEN** A ends
- **THEN** A was heard to its end at full volume, and B starts as soon as it has loaded

### Requirement: The coming blend is shown
While "Auto mix" is on, the now-playing bar SHALL mark on the waveform where the playing track blends into the next, and SHALL say below it which track comes next, how they blend and when. Beatmatched blends and crossfades SHALL be told apart. Nothing SHALL be shown with "Auto mix" off, and on the phone.

#### Scenario: On the beat
- **GIVEN** A at 126 BPM blends into "Lux - Odyssee" at 128 BPM over 32 beats
- **WHEN** A has 1:12 left until the blend
- **THEN** the blend is marked on the waveform and the bar says "Next: Lux - Odyssee · on the beat, 32 beats · 128 BPM played at 126 · in 1:12"

#### Scenario: Crossfade
- **GIVEN** neither track has a beat grid in rekordbox
- **WHEN** A plays
- **THEN** its last 8 seconds are marked in another colour and the bar says "Next: Lux - Odyssee · crossfade, 8 s · in 1:12"

#### Scenario: No blend
- **WHEN** the playing or the next track is under a minute or over 15 minutes long, too little of the playing one is left, or the next one wasn't decoded in time
- **THEN** nothing is marked and the bar says "Next: Lux - Odyssee · no blend, a track is under a minute", "… no blend, a track is over 15 minutes", "… no blend, not enough of this track left" or "… no blend, the next track couldn't be loaded in time"

#### Scenario: During a blend
- **WHEN** A blends into B
- **THEN** the bar says "Blending into this track" until A has faded out

#### Scenario: Queue changes
- **WHEN** the user turns "Shuffle" on and another track comes next
- **THEN** the line and the mark show the blend into that track

#### Scenario: Last track or auto mix off
- **WHEN** the last track of the queue plays, or the user turns "Auto mix" off
- **THEN** no blend is marked and none is announced

