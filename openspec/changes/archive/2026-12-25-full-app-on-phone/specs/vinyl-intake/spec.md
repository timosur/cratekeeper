# Spec Delta

## ADDED Requirements

### Requirement: Drafts open on two devices
Saving a draft SHALL NOT discard what was saved to it elsewhere since it was opened, in both libraries.

#### Scenario: Snippet cut on the phone
- **WHEN** a draft is open on the Mac, the phone cuts a snippet for it, and the user then edits a title on the Mac
- **THEN** the title is not saved, the snippet stays, and the Mac says "This draft was changed on another device. Open it again."

#### Scenario: One device
- **WHEN** the user edits a title while a snippet of the same draft is being saved on the same device
- **THEN** both are kept

#### Scenario: Finished elsewhere
- **WHEN** the user edits a draft that was finished or deleted on the other device
- **THEN** no draft is created again and the app says "This draft no longer exists."

## MODIFIED Requirements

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
