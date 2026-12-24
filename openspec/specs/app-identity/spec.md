# app-identity Specification

## Purpose

Defines the name the app shows to the user and to outside services, and what must carry over when that name changes.

## Requirements

### Requirement: App is named Cratekeeper
The app SHALL show the name "Cratekeeper" wherever it names itself: the macOS app bundle, dock, window title, the header in the UI and the release downloads.

#### Scenario: Installed app
- **WHEN** the user installs the app from a release `.dmg`
- **THEN** it appears in Applications and the dock as "Cratekeeper"

#### Scenario: Main window
- **WHEN** the app opens
- **THEN** the window title and the header read "Cratekeeper"

#### Scenario: Release downloads
- **WHEN** a version tag is pushed and the release workflow finishes
- **THEN** the GitHub release is named "Cratekeeper <tag>" and the `.dmg` file names start with "Cratekeeper"

### Requirement: Settings survive the rename
Settings saved by a version released as "Genre Sorter" SHALL still apply after updating to Cratekeeper.

#### Scenario: Remembered library root
- **GIVEN** the user picked a library root in Genre Sorter
- **WHEN** they open Cratekeeper for the first time
- **THEN** the same library root is loaded without asking

#### Scenario: Remembered theme
- **GIVEN** the user chose Light or Dark in Genre Sorter
- **WHEN** they open Cratekeeper for the first time
- **THEN** the same theme is applied

### Requirement: App folders in the library are not genres
A copy of the app inside the library root SHALL NOT be listed as a genre, under either the old or the new name.

#### Scenario: Old app bundle in the library root
- **WHEN** the library root contains `Genre Sorter.app`
- **THEN** it is not offered as a genre

#### Scenario: New app bundle in the library root
- **WHEN** the library root contains `Cratekeeper.app`
- **THEN** it is not offered as a genre

### Requirement: Outside services see the new name
Requests and exports the app sends to outside services SHALL identify the app as Cratekeeper.

#### Scenario: MusicBrainz lookup
- **WHEN** the user clicks Find for a year
- **THEN** the request's user agent names Cratekeeper and links to the Cratekeeper repository

#### Scenario: rekordbox XML export
- **WHEN** the user clicks Export Rekordbox XML
- **THEN** the file's product name is "Cratekeeper"
