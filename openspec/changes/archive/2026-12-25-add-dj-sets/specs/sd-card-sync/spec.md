# Spec Delta

## MODIFIED Requirements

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
