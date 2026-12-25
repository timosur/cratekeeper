# sd-card-sync Specification

## Purpose

Lets the user put a chosen part of a library, with its playlists, on the SD card of an offline MP3 player and keep the card up to date without copying everything again.

## Requirements

### Requirement: Choose what goes on the card
On the Mac, Library SHALL offer "Sync to SD card…". There the user SHALL pick a folder on the card, the genres to copy (in Electronic also per genre the years), in Electronic the sets in `01 Sets` as a whole or by year, and the playlists to copy. The choices SHALL be remembered per library across restarts. The phone SHALL NOT offer it.

#### Scenario: Electronic
- **WHEN** the user opens "Sync to SD card…" in Electronic
- **THEN** each genre can be picked as a whole or by its years

#### Scenario: Commercial
- **WHEN** the user opens it in Commercial
- **THEN** genres are offered without years

#### Scenario: Remembered
- **WHEN** the user opens it again after a restart
- **THEN** the card folder, genres, years and playlists picked last time for that library are picked

#### Scenario: Sets
- **GIVEN** Electronic has sets filed under 2023 and 2024
- **WHEN** the user picks "01 Sets" for 2024 only and syncs
- **THEN** the sets of 2024 are at `Cratekeeper/Electronic/01 Sets/2024/` on the card and those of 2023 are not

#### Scenario: Sets not filed yet
- **WHEN** the user picks "01 Sets" as a whole
- **THEN** MP3s still to be filed are copied too

### Requirement: Card layout
The app SHALL write a library into `<card folder>/Cratekeeper/<Electronic|Commercial>/` with the library's own folder layout below it, and each picked playlist as `<Library folder>/Playlists/<name>.m3u` with paths relative to that file. A playlist's tracks SHALL be copied even if their genre is not picked. Missing playlist entries SHALL be left out of the `.m3u`.

#### Scenario: Electronic track
- **WHEN** `Techno/2024/a.mp3` of Electronic is synced
- **THEN** it is at `Cratekeeper/Electronic/Techno/2024/a.mp3` on the card

#### Scenario: Playlist
- **GIVEN** the picked playlist "Car" holds `House/2021/b.mp3` and House is not picked
- **WHEN** the card is synced
- **THEN** b.mp3 is copied and `Cratekeeper/Electronic/Playlists/Car.m3u` lists `../House/2021/b.mp3`

### Requirement: Check before syncing
Before writing anything, the app SHALL show how many tracks it will copy and how many megabytes that is, how many it will remove from the card, and the free space on the card. The user SHALL start the sync with "Sync". If the tracks to copy don't fit, "Sync" SHALL be disabled and the app SHALL say "Not enough space on the card: <needed> MB needed, <free> MB free."

#### Scenario: Summary
- **WHEN** 12 tracks are new and 3 are no longer picked
- **THEN** the dialog says "Copies 12 tracks (96 MB), removes 3 from the card. 1,840 MB free." before anything is written

#### Scenario: Card full
- **WHEN** the tracks to copy need more space than the card has
- **THEN** "Sync" is disabled with that message and nothing is written

### Requirement: Sync copies only changes
A sync SHALL copy a track only if the card has no file at its path or one of another size or modification time (2 seconds tolerance). It SHALL remove, from the library's folder on the card, only files that are no longer picked. Files outside `<card folder>/Cratekeeper/<Library>/` SHALL never be written or removed. The music files in the library SHALL only be read.

#### Scenario: Second sync
- **GIVEN** the card was synced and nothing changed
- **WHEN** the user syncs again
- **THEN** the summary says "Copies 0 tracks (0 MB), removes 0 from the card." and no file is written

#### Scenario: Genre removed from the selection
- **WHEN** the user unpicks Techno and syncs
- **THEN** the card's `Cratekeeper/Electronic/Techno/` files are removed and the library's Techno files are untouched

#### Scenario: Other files on the card
- **GIVEN** the card holds `Podcasts/x.mp3` and `Cratekeeper/Commercial/Pop/y.mp3`
- **WHEN** Electronic is synced
- **THEN** both files are still on the card

### Requirement: Sync failures leave a usable card
A copied file SHALL appear under its name only once it is fully written. If the card is removed or a file fails, the sync SHALL stop or skip that file, report "Synced <n> of <m> tracks. <k> failed: <file>: <reason>", and leave every file already on the card whole. The next sync SHALL pick up where it stopped.

#### Scenario: Card pulled out
- **WHEN** the card is removed halfway through a sync
- **THEN** the app says "The SD card is no longer connected. Synced <n> of <m> tracks." and no file in the library changed

#### Scenario: Interrupted, then synced again
- **GIVEN** a sync stopped while copying a.mp3
- **WHEN** the user syncs again
- **THEN** no half-written copy of a.mp3 remains on the card and a.mp3 is copied whole

#### Scenario: Name the card can't store
- **WHEN** a file name contains a character the card's file system rejects
- **THEN** that file is reported as failed and the others are synced

### Requirement: Card folder must be on another disk
The app SHALL refuse a card folder on the same disk as the library, or not connected, with "Pick a folder on the SD card. <folder> is on the same disk as the library." or "<folder> is not connected. Insert the SD card and try again."

#### Scenario: Card not inserted
- **WHEN** the remembered card folder doesn't exist when the user opens the dialog
- **THEN** it says "/Volumes/MP3 is not connected. Insert the SD card and try again." and writes nothing

#### Scenario: Library disk picked
- **WHEN** the user picks a folder on the library's own disk
- **THEN** it is refused with that message and nothing is written
