## ADDED Requirements

### Requirement: The coming blend is shown
While "Auto mix" is on, the now-playing bar SHALL mark on the waveform where the playing track blends into the next, and SHALL say below it which track comes next, how they blend and when. Beatmatched blends and crossfades SHALL be told apart. Nothing SHALL be shown with "Auto mix" off, and on the phone.

#### Scenario: On the beat
- **GIVEN** A at 126 BPM blends into "Lux - Odyssee" at 128 BPM over 32 beats
- **WHEN** A has 1:12 left until the blend
- **THEN** the blend is marked on the waveform and the bar says "Next: Lux - Odyssee · on the beat, 32 beats · 128 BPM played at 126 · in 1:12"

#### Scenario: Crossfade
- **GIVEN** the next track has no beat grid in rekordbox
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

## MODIFIED Requirements

### Requirement: Beatmatched blend
When rekordbox's beat grids of both tracks are known and steady, and the next track needs at most 6 % of tempo change, the player SHALL bring the next track to the tempo the playing one is heard at, its pitch moving with it, and start the blend on the first beat of a bar in both. The blend SHALL last 64, 32 or 16 beats, the longest that is not longer than the playing track's outro and the next track's intro as rekordbox's phrase analysis marks them. When they are not known for both tracks, it SHALL last 32 beats if that is at most 8 % of the shorter track and not longer than an outro or intro that is known, else 16. It SHALL last fewer beats, down to 8, when the longer ones don't fit: too little of the playing track is left, or a grid is steady only for the shorter stretch. It SHALL use the last bars of the playing track that leave room for it, in step with the phrases of an outro at least as long as the blend. The next track SHALL keep that tempo until its own blend or end.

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
- **WHEN** A reaches the last 32 beats of its outro
- **THEN** they blend over 32 beats

#### Scenario: Both very long
- **GIVEN** A has an outro of 100 beats and B an intro of 128
- **WHEN** A is 32 beats into its outro
- **THEN** they blend over 64 beats

#### Scenario: No outro
- **GIVEN** both tracks have phrases, but A has no outro
- **WHEN** A reaches its last 16 beats that start on a bar
- **THEN** they blend over 16 beats, however long the tracks are

#### Scenario: Phrases not known
- **GIVEN** A and B are 6 minutes long at 126 BPM and rekordbox has no phrases for B
- **WHEN** A reaches its last 32 beats that start on a bar
- **THEN** they blend over 32 beats
