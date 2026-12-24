# vinyl-snippets Specification

## Purpose

Gets the audio for each track of a vinyl draft, from a recording, and keeps all of it as the track's MP3 unless the user cuts a part.

## Requirements

### Requirement: Record a track
The user SHALL be able to record a track's audio from a chosen audio input, with a level meter and a live waveform while recording, and stop the recording themselves.

#### Scenario: Record from the turntable
- **WHEN** the user picks an input, starts recording and stops after playing part of the record
- **THEN** the recorded audio is loaded for the track

#### Scenario: Live waveform
- **WHEN** a recording is running
- **THEN** the incoming audio's level scrolls by as a waveform until the recording stops

#### Scenario: Microphone access denied
- **WHEN** macOS denies the app access to audio input
- **THEN** the screen says so and how to allow it in System Settings

### Requirement: Save the whole audio
Recorded audio SHALL be saved whole as the track's snippet, without a cutting step.

#### Scenario: Keep the whole track
- **WHEN** the user stops a recording
- **THEN** the track's snippet is that whole audio and the track no longer counts as missing a snippet

### Requirement: Play snippets in the draft
Every draft track with a snippet SHALL show the snippet's waveform and a play/pause button under the track. Space SHALL play and pause the snippet played last.

#### Scenario: Snippet saved
- **WHEN** a track gets a snippet
- **THEN** its waveform appears under the track without starting playback

### Requirement: Cut the snippet by hand
The user SHALL be able to cut an existing snippet later: its waveform is shown with nothing selected, and the user can select a start and end and listen to the selection before saving. The saved selection replaces the track's snippet. Nothing changes until the user saves.

#### Scenario: Cut and save
- **WHEN** the user opens Cut on a track's snippet, selects 0:45–1:15 and saves
- **THEN** the track's snippet is exactly that 30-second part

#### Scenario: Replace a snippet
- **WHEN** the user loads other audio for a track that already has a snippet
- **THEN** the new snippet replaces the old one

### Requirement: Required tools
Recording and cutting SHALL need `ffmpeg` installed on the Mac. The app SHALL NOT bundle them.

#### Scenario: Tool missing
- **WHEN** `ffmpeg` cannot be found
- **THEN** the affected buttons are disabled and the screen shows the Homebrew command that installs the missing tool
