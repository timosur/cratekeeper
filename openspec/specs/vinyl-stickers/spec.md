# vinyl-stickers Specification

## Purpose

Prints the sleeve sticker of each vinyl record from the current state of its tracks in the library, on the user's A4 sticker sheets.

## Requirements

### Requirement: List vinyl records to print
The Print stickers view SHALL list every vinyl record found in the library (genre folders and the incoming folder), grouped by record ID, with its label and release title, and mark records not printed yet.

#### Scenario: Tracks in different genres
- **WHEN** record `000017` has A1 in `Deep House/2019` and B1 still in `00 New`
- **THEN** it is listed once, with both tracks

#### Scenario: Select not printed
- **WHEN** the user clicks "Select not printed"
- **THEN** exactly the records never printed are selected

### Requirement: Sticker content
Each sticker SHALL show the header `<ID> - <Label> - <Release>` and one line per track in side order: `<position> - <stars>✳ - <key> - <BPM> - <Genre> - <Artist> - <Title>`, without the `[<id>-<position>]` prefix. A missing field SHALL be left out with its separator, never printed as "null" or empty.

#### Scenario: Sorted track
- **WHEN** A1 is rated 3 stars, has key 2A and BPM 122, and is sorted into `Melodic Techno`
- **THEN** its line reads `A1 - 3✳ - 2A - 122 - Melodic Techno - <Artist> - <Title>`

#### Scenario: Unsorted, unanalysed track
- **WHEN** a track is still in the incoming folder, unrated and without key or BPM
- **THEN** its line reads `<position> - <Artist> - <Title>`

### Requirement: Key and BPM source
Key and BPM SHALL come from the file's tags, and when a tag is empty, from rekordbox's analysis of that file if rekordbox has one.

#### Scenario: Analysed in rekordbox only
- **WHEN** a vinyl MP3 has no key tag but rekordbox has analysed it as 7A
- **THEN** the sticker shows 7A

#### Scenario: rekordbox not available
- **WHEN** the rekordbox library cannot be read
- **THEN** stickers print with tag values only and the view says key/BPM from rekordbox are missing

### Requirement: Sheet layout
Stickers SHALL be laid out for A4 sheets of 12 stickers, 2 columns × 6 rows, each 97 × 42.3 mm, filling positions left to right, top to bottom. Text SHALL shrink to fit a sticker, down to a minimum readable size; a record that still does not fit SHALL continue on the next sticker, each part marked `(1/2)`, `(2/2)`.

#### Scenario: Four tracks
- **WHEN** a record with four tracks is printed
- **THEN** it fits on one sticker

#### Scenario: Too many tracks for one sticker
- **WHEN** a record's tracks do not fit at the minimum text size
- **THEN** it continues on the next sticker and both carry the ID with `(1/2)` and `(2/2)`

#### Scenario: Start position on a used sheet
- **WHEN** the user sets the first free position on a partly used sheet to 5
- **THEN** printing starts at the 5th sticker and positions 1–4 stay blank

### Requirement: Printing
Print SHALL open the macOS print dialog with the selected stickers at 100% scale and remember the printed record IDs.

#### Scenario: Print
- **WHEN** the user prints records `000016` and `000017`
- **THEN** the print dialog opens with their stickers, and afterwards both are no longer marked as not printed

#### Scenario: Test print
- **WHEN** the user prints a test page
- **THEN** a sheet with the 12 sticker outlines prints so alignment can be checked on plain paper, and no record is marked as printed
