# Proposal

## Why

Each vinyl sleeve carries a sticker with its record ID and per-track rating, key, BPM, genre, artist and title. Today they are printed from vinyl-manager and laid out by hand in Canva. Once vinyl-manager is gone, Cratekeeper has to print them, from the tracks' current sorted state, so a re-sorted genre or a new rating can simply be reprinted.

## What Changes

- New **Print stickers** view: lists every vinyl record in the library by ID (from `[VINYL …]` files in genre folders and `00 New`), marks which have not been printed yet, and lets the user pick records to print.
- Each sticker: header `000016 - Label - Release`, then one line per track `A1 - 3✳ - 2A - 122 - Genre - Artist - Title`. Genre comes from the Genre folder the track is sorted into; rating, key and BPM from the file, with key and BPM from rekordbox's analysis when the file has none. Empty fields are left out.
- Layout for the user's sheets: A4, 12 stickers (2 × 6), 97 × 42.3 mm each. Text shrinks to fit; a record that still does not fit continues on the next sticker.
- Printing goes through the macOS print dialog. Printed IDs are remembered so "not printed yet" works.

## Capabilities

### New Capabilities

- `vinyl-stickers`: choosing vinyl records and printing their sleeve stickers onto A4 sticker sheets.

### Modified Capabilities

None. Depends on `vinyl-intake` (add-vinyl change) for the vinyl file naming and tags.

## Impact

- `src-tauri/src/lib.rs`: command that groups `[VINYL …]` files by record and reads their tags, plus a read-only lookup of BPM/key in rekordbox's `master.db` via rbl-db.
- `src/App.tsx` plus a new print view with print-only CSS (`@page` A4).
- Library: `_VINYL/printed.json` with the printed IDs.
- README: Print stickers section.
