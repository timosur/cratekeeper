## ADDED Requirements

### Requirement: Auto mix on the phone
The phone's now-playing bar SHALL offer "Auto mix" with the same blends as on the Mac. The choice SHALL be the phone's own. With the screen locked, playback SHALL go on from track to track; where the phone doesn't allow blending then, the next track SHALL start after the current one has ended.

#### Scenario: Blend on the phone
- **GIVEN** the page is open and "Auto mix" is on
- **WHEN** A reaches the start of its blend
- **THEN** A fades out while B fades in, as on the Mac

#### Scenario: Screen locked
- **GIVEN** a queue plays with "Auto mix" on
- **WHEN** the phone is locked and the current track ends
- **THEN** the current track was heard to its blend or end without interruption, and the next track plays

#### Scenario: Off
- **GIVEN** "Auto mix" is off
- **WHEN** the phone is locked and the current track ends
- **THEN** the next track plays, as before this change

#### Scenario: Sort takes over
- **WHEN** the user plays a track on Sort during a blend
- **THEN** both tracks of the blend stop and Sort's track plays

#### Scenario: Narrow bar
- **WHEN** the now-playing bar is shown at a width of 375 px
- **THEN** all five buttons are reachable without scrolling sideways and are at least 44 px high

#### Scenario: Outside the library
- **WHEN** a phone asks for the beats of a path outside the two libraries
- **THEN** it is refused with "This track is not in the library."

#### Scenario: rekordbox's library can't be read
- **WHEN** a phone asks for beats and the Mac can't read rekordbox's library
- **THEN** the phone says "Auto mix can't read rekordbox's beat grids, so tracks are only crossfaded." and learns no folder or file name of the Mac
