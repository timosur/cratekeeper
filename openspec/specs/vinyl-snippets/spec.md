# vinyl-snippets Specification

## Purpose

Gets the audio for each track of a vinyl draft, from a recording, and lets the user keep all of it or cut the part that becomes the track's MP3.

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

### Requirement: Cut the snippet by hand
Loaded audio SHALL be shown as a waveform the user can play, select a start and end on, and listen to before saving. The saved selection becomes the track's snippet. Nothing is saved until the user saves.

#### Scenario: Cut and save
- **WHEN** the user selects 0:45–1:15 on the waveform and saves
- **THEN** the track's snippet is exactly that 30-second part and the track no longer counts as missing a snippet

#### Scenario: Replace a snippet
- **WHEN** the user loads other audio for a track that already has a snippet and saves a new cut
- **THEN** the new snippet replaces the old one

### Requirement: Required tools
Recording and cutting SHALL need `ffmpeg` installed on the Mac. The app SHALL NOT bundle them.

#### Scenario: Tool missing
- **WHEN** `ffmpeg` cannot be found
- **THEN** the affected buttons are disabled and the screen shows the Homebrew command that installs the missing tool
