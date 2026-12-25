## ADDED Requirements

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
When rekordbox's beat grids of both tracks are known and steady, and the next track needs at most 6 % of tempo change, the player SHALL bring the next track to the tempo the playing one is heard at, its pitch moving with it, and start the blend on the first beat of a bar in both. The blend SHALL last 16 beats, or 8 when 16 don't fit: too little of the playing track is left, or a grid is steady only for the shorter stretch. It SHALL use the last bars of the playing track that leave room for it. The next track SHALL keep that tempo until its own blend or end.

#### Scenario: Tempos close together
- **GIVEN** A at 126 BPM and B at 128 BPM, both analysed in rekordbox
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

### Requirement: Plain crossfade
When a beatmatched blend isn't possible, the player SHALL fade the last 8 seconds of the playing track into the first 8 seconds of the next one, which plays at its own tempo. It SHALL NOT show a message for a track that rekordbox hasn't analysed. When rekordbox's library can't be read at all, it SHALL say so once per queue.

#### Scenario: Not analysed
- **GIVEN** B has no beat grid in rekordbox
- **WHEN** A has 8 seconds left
- **THEN** A fades out and B fades in over 8 seconds, and no message is shown

#### Scenario: Tempos too far apart
- **GIVEN** A is heard at 126 BPM and B has 140 BPM
- **WHEN** A has 8 seconds left
- **THEN** they crossfade over 8 seconds and B plays at 140 BPM

#### Scenario: Unsteady tempo
- **GIVEN** B's beat grid changes tempo within its first 8 beats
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

## MODIFIED Requirements

### Requirement: Now-playing bar
While a queue exists, a bar SHALL show the current track's cover, title and artist, its waveform with the played part, and buttons "Previous", "Play"/"Pause", "Next" and "Shuffle", on the Mac also "Auto mix". Clicking or tapping the waveform SHALL play from that point. The bar SHALL stay, and playback SHALL go on, when the user switches screens within the same library.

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
