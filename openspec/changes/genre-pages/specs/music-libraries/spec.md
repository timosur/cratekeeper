# Spec Delta

## ADDED Requirements

### Requirement: Genre pages on the Sort screen
On the Mac, the Sort screen SHALL show the library's genres by name in pages of nine pads, so that a track can be sorted into any of them. `1`–`9` and `Enter` SHALL act on the page shown. The page SHALL stay the same after a track is moved and while other screens are open.

#### Scenario: More than nine genres
- **WHEN** the library has 12 genres and the Sort screen is opened for the first time
- **THEN** the pads show genres 1 to 9, with "Page 1 of 2" and the buttons "Previous genres" and "Next genres"

#### Scenario: Sort into a genre on the second page
- **WHEN** the library has 12 genres, page 2 is shown and the user presses `1` or `Enter`
- **THEN** the track moves into the tenth genre

#### Scenario: Empty pad
- **WHEN** the library has 12 genres, page 2 is shown and the user presses `4`
- **THEN** nothing is moved, and pads 4 to 9 say "Empty"

#### Scenario: Switch pages by key
- **WHEN** the user presses `G`
- **THEN** the next page is shown, and after the last page the first one

#### Scenario: Back from the first page
- **WHEN** page 1 is shown and the user clicks "Previous genres"
- **THEN** the last page is shown

#### Scenario: Nine genres or fewer
- **WHEN** the library has nine genres
- **THEN** no page number and no page buttons are shown, and `G` changes nothing

#### Scenario: Shown page disappears
- **WHEN** page 2 is shown and a rescan finds only nine genres
- **THEN** the pads show these nine genres
