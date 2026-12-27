# vinyl-intake Specification

## Purpose

Lets the user register a vinyl release from Discogs and turn it into one tagged MP3 snippet per track, so vinyls are sorted and found like digital tracks.

## Requirements

### Requirement: Discogs release lookup
The Add vinyl screen SHALL search Discogs by free text (artist, title, catalog number or barcode) or a Discogs release URL, list the matches with cover, artist, title, label, catalog number and year, and let the user pick one.

#### Scenario: Search by catalog number
- **WHEN** the user searches for a catalog number
- **THEN** matching Discogs releases are listed and none is chosen until the user picks one

#### Scenario: Discogs release URL
- **WHEN** the user pastes a Discogs release URL
- **THEN** that release is opened directly without a result list

#### Scenario: Release already in the library
- **WHEN** the picked release's catalog number and label match a vinyl already in either library or in a draft
- **THEN** the screen says which record ID has it and asks before creating another

### Requirement: Discogs token
The app SHALL use a Discogs personal token entered once by the user and stored in the macOS Keychain.

#### Scenario: No token yet
- **WHEN** the user opens Add vinyl without a stored token
- **THEN** the screen asks for the token and links to the Discogs page where it is created

#### Scenario: Rejected token
- **WHEN** Discogs rejects the stored token
- **THEN** the screen says so and asks for a new one

### Requirement: Record IDs
Each new release SHALL get the next free six-digit record ID: one higher than the highest ID found in vinyl file names anywhere in both libraries and in their drafts.

#### Scenario: Next ID
- **GIVEN** the highest ID in the library is `000140` and drafts use `000141`
- **WHEN** the user picks a new release
- **THEN** its draft gets `000142`

#### Scenario: Shared sequence
- **GIVEN** the highest ID in Electronic is `000140` and Commercial has no vinyl
- **WHEN** the user adds a release in Commercial
- **THEN** its draft gets `000141`

#### Scenario: Other library is missing
- **WHEN** the user picks a release while the folder chosen for the other library does not exist
- **THEN** no draft is created and the screen names the missing folder

#### Scenario: No vinyl yet
- **WHEN** no vinyl exists yet in either library or in drafts
- **THEN** the first release gets `000001`

### Requirement: Drafts
Picking a release SHALL create a draft holding its ID, release data and tracklist (side positions, artist, title). Drafts SHALL be kept in the library's `_VINYL` folder, listed on the Add vinyl screen, and survive restarts.

#### Scenario: Unfinished release
- **WHEN** the user leaves the screen before every track has a snippet
- **THEN** the draft stays and is listed with how many tracks still need a snippet

#### Scenario: Delete a draft
- **WHEN** the user deletes a draft
- **THEN** the draft with its audio is moved to `_BACKUP_ORGANIZE/_TRASH`, and its ID is free again only if it was the highest

#### Scenario: Edit tracklist
- **WHEN** the Discogs tracklist is wrong or incomplete
- **THEN** the user can edit artist, title and position, and add or remove tracks in the draft

### Requirement: Finishing a release
A draft SHALL be finishable only when every track has a cut snippet. Finishing SHALL write one MP3 per track into the incoming folder and then delete the draft.

#### Scenario: Missing snippet
- **WHEN** any track in the draft has no snippet
- **THEN** Finish is disabled and the tracks without one are marked

#### Scenario: Finish
- **WHEN** the user finishes a complete draft for record `000123`
- **THEN** each track appears in the incoming queue as `[000123-<position>] <Artist> - <Title>.mp3` and the draft is gone

#### Scenario: Name conflict
- **WHEN** a file with the same name already exists in the incoming folder
- **THEN** nothing is written, the draft stays, and the conflicting file is named

### Requirement: Vinyl MP3 tags
Each vinyl MP3 SHALL carry: title `[<id>-<position>] <Title>`, track artist, album (release title), label, catalog number, year, the Discogs cover as artwork, and a comment with the Discogs release URL, format and styles. Genre and rating SHALL be left empty for the user to set while sorting. Files and titles starting with `[VINYL <id>-<position>]`, as earlier versions wrote them, SHALL still be recognised everywhere as vinyl tracks of that record.

#### Scenario: CDJ shows the record ID
- **WHEN** a vinyl track is browsed on a CDJ or in rekordbox
- **THEN** its title starts with `[000123-A1]`

#### Scenario: Ready to sort
- **WHEN** a vinyl MP3 is selected in the incoming queue
- **THEN** it shows the release year as the target year and needs a rating and a genre like any other MP3

### Requirement: Year lookup ignores the vinyl prefix
The year Find (MusicBrainz) SHALL search with the title stripped of a leading `[<id>-<position>]` prefix.

#### Scenario: Find for a vinyl track
- **WHEN** the user clicks Find on `[000123-A1] Raven`
- **THEN** MusicBrainz is searched for the title "Raven"

### Requirement: Vinyl collection view
The Vinyls screen SHALL list every vinyl record in the library (genre folders and the incoming folder, not the trash), grouped by record ID, with release, label, catalog number, year and per track its position, artist, title, location and rating. It SHALL be filterable and let the user play a track.

#### Scenario: Tracks in different places
- **WHEN** record `000017` has A1 in `Deep House/2019` and B1 in `00 New`
- **THEN** it is listed once with both tracks and their locations

#### Scenario: Trashed tracks are not listed
- **WHEN** a vinyl track was deleted in Sort and sits in `_BACKUP_ORGANIZE/_TRASH`
- **THEN** it is not listed and does not count as "already in the library" when adding the release again

### Requirement: Delete a vinyl record
Delete record SHALL, after a confirmation, move all tracks of that record to `_BACKUP_ORGANIZE/_TRASH`. Its record ID SHALL NOT be given to a new release afterwards.

#### Scenario: Delete
- **WHEN** the user confirms Delete record on `000016`
- **THEN** its tracks are in the trash folder, the record is gone from the list, and the next new release does not get `000016`

### Requirement: Drafts open on two devices
Saving a draft SHALL NOT discard what was saved to it elsewhere since it was opened, in both libraries.

#### Scenario: Snippet cut on the phone
- **WHEN** a draft is open on the Mac, the phone cuts a snippet for it, and the user then edits a title on the Mac
- **THEN** the title is not saved, the snippet stays, and the Mac says "This draft was changed on another device. Open it again."

#### Scenario: Changed by another program
- **WHEN** another program puts a snippet into a draft and the user returns to the window
- **THEN** the list of drafts counts that snippet

#### Scenario: One device
- **WHEN** the user edits a title while a snippet of the same draft is being saved on the same device
- **THEN** both are kept

#### Scenario: Finished elsewhere
- **WHEN** the user edits a draft that was finished or deleted on the other device
- **THEN** no draft is created again and the app says "This draft no longer exists."
