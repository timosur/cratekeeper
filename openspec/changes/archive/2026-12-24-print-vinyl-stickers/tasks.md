# Tasks

## 1. Collect records

- [x] 1.1 Add a command that walks Genre/Year folders and the incoming folder for `[VINYL …]` files and returns records grouped by ID with label, release and per-track position, stars, key, BPM, genre (folder), artist and title without the prefix; verify with a unit test on a temp library with tracks of one record in two genres and in the incoming folder
- [x] 1.2 Fill missing key/BPM from rekordbox via a read-only rbl-db open, looked up by path, key in Camelot; verify with a unit test using `rbl_db::fixture` and by checking a known analysed track in the dev app
- [x] 1.3 Read and write `_VINYL/printed.json`; verify with a round-trip unit test

## 2. Print view

- [x] 2.1 Add the Print stickers view: record list with not-printed markers, "Select not printed", start position 1–12; verify the list matches the library in the dev app
- [x] 2.2 Build the sticker text with missing fields and their separators left out; verify with a unit test covering a full line and a line with only position, artist and title
- [x] 2.3 Add the print-only A4 layout (2 × 6, 97 × 42.3 mm, centred) with shrink-to-fit from 9 pt to 6 pt and `(n/m)` splitting; verify in the print preview with a 4-track and an 8-track record
- [x] 2.4 Add Print (opens the dialog, then asks "Did it print?" before marking IDs printed) and Test page (outlines only, marks nothing); verify both from the built app

## 3. Check on paper

- [x] 3.1 Print the test page on plain paper, compare with a sticker sheet, adjust the margin constants if needed, then print one real sheet; verify each sticker's text sits inside its sticker
- [x] 3.2 Add a Print stickers section to the README (sheet format, print at 100%, test page, start position); verify it matches the view

## Workflow follow-up

- Archive this change after release.
