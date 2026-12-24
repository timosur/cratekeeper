# rekordbox-export Specification

## Purpose

Defines how each library's tracks and playlists are placed in rekordbox, and which of the user's existing playlists and tracks an export must leave alone.

## Requirements

### Requirement: Export covers the active library
Write to Rekordbox DB and Export XML SHALL export only the active library, and the result message SHALL name it. An export SHALL NOT add, remove, relocate or re-file tracks and playlists of the other library.

#### Scenario: Export Commercial after Electronic
- **GIVEN** Electronic was exported before
- **WHEN** the user exports Commercial
- **THEN** Electronic's folders, playlists, Alltime Favs and tracks in rekordbox are unchanged

#### Scenario: Export Electronic after Commercial
- **GIVEN** Commercial was exported before
- **WHEN** the user exports Electronic
- **THEN** the `Commercial` folder and its tracks in rekordbox are unchanged

### Requirement: Electronic playlists
Electronic SHALL be exported as one top-level folder per genre with one playlist per year, as before this change.

#### Scenario: Existing rekordbox library
- **GIVEN** a rekordbox library written by an earlier version
- **WHEN** the user exports an unchanged Electronic library
- **THEN** no folder or playlist is added, moved or deleted

### Requirement: Commercial playlists
Commercial SHALL be exported into a top-level folder named `Commercial` with one playlist per genre, holding exactly the tracks in that genre folder.

#### Scenario: Genre that exists in both libraries
- **GIVEN** both libraries have a genre House
- **WHEN** both are exported
- **THEN** rekordbox has the Electronic folder `House` with year playlists and the playlist `Commercial/House`, and neither contains the other's tracks

#### Scenario: Track moved to another genre
- **GIVEN** an exported track was moved from Pop to Schlager
- **WHEN** Commercial is exported again
- **THEN** it is in the Schlager playlist only and keeps its cues and rating in rekordbox

#### Scenario: XML export
- **WHEN** the user exports Commercial as XML
- **THEN** `rekordbox.xml` in Commercial's root has a `Commercial` folder with one playlist per genre

### Requirement: Reserved folder name
An export of Electronic SHALL be refused, before anything is written, while Electronic has a genre folder named `Commercial` in any letter case.

#### Scenario: Electronic genre named Commercial
- **GIVEN** the folder `Electronic/Commercial/2024` with a track
- **WHEN** the user exports Electronic
- **THEN** the export stops with a message to rename the genre, and neither `master.db` nor `rekordbox.xml` is changed

### Requirement: Commercial favourites
The `Commercial` folder SHALL start with one `★ Alltime Favs` playlist holding all Commercial tracks rated 5 stars in rekordbox. It SHALL NOT be created while there are none.

#### Scenario: Five-star tracks in two genres
- **GIVEN** a 5-star track in Pop and one in Schlager
- **WHEN** Commercial is exported
- **THEN** both are in `Commercial/★ Alltime Favs`

### Requirement: Playlists the user made
An export of Commercial SHALL delete a playlist only when its genre folder still exists but holds no tracks. Any other playlist in the `Commercial` folder that is not named like a genre on disk SHALL be left alone.

#### Scenario: Hand-made playlist
- **GIVEN** the user created a playlist `Opening set` in the `Commercial` folder
- **WHEN** Commercial is exported
- **THEN** the playlist and its tracks are unchanged

#### Scenario: Emptied genre
- **GIVEN** the last track was moved out of the exported genre Trance
- **WHEN** Commercial is exported again
- **THEN** the playlist `Commercial/Trance` is deleted
