# Design

## Context

Vinyl tracks are MP3s named `[VINYL <id>-<position>] …` (add-vinyl change), spread over `Genre/Year` folders and `00 New`. The app already walks `Genre/Year` folders (`genre_year_tracks`), reads tags with lofty (incl. POPM stars) and opens rekordbox's `master.db` through rbl-db, which also has a read-only open (`OpenMode`, `open_installed_read_only`) and track details with `bpm_x100` and `key_id`. Tauri's webview supports `window.print()` on macOS.

## Goals / Non-Goals

**Goals:**
- Print stickers that match the current library, in the user's existing text format, on their 2 × 6 sheets.

**Non-Goals:**
- Other sheet formats, a layout editor, QR codes, PDF export.
- Writing key/BPM from rekordbox back into the files.

## Decisions

- **Records come from file names.** One walk over `Genre/Year` folders plus the incoming folder, keeping files whose name starts with `[VINYL `; group by the six-digit ID, sort tracks by position. Tags are read only for those files. Label and release come from the TPUB and TALB tags of the first track.
- **Genre = the Genre folder**, not the genre tag; tracks in the incoming folder have none. This is what the user sorted, and it is what rekordbox shows as the playlist folder.
- **Key/BPM fallback from rekordbox read-only.** Open `master.db` read-only with rbl-db, look up each vinyl file by path, take BPM (`bpm_x100 / 100`, rounded) and the key name in Camelot (the notation on the existing stickers). Read-only access works while rekordbox runs; if it fails, print with tag values and say so.
- **Layout in HTML/CSS, printed with `window.print()`.** A print-only view with `@page { size: A4; margin: 0 }` and absolutely positioned 97 × 42.3 mm boxes. With no gaps between stickers, the grid is centred: 8 mm left/right, 21.6 mm top/bottom. Each sheet is the full 210 mm wide, because WebKit enlarges narrower content by up to 6.7%. The dialog must print at 100% scale; the view says so. Alternative: generating a PDF in Rust — a new dependency for the same result.
- **Fit text in the browser:** start at 9 pt and step down by 0.5 pt to 6 pt while the content overflows its box; if it still overflows at 6 pt, split the track lines over as many stickers as needed and add `(n/m)` to the header.
- **Start position:** a field "first free sticker on the sheet" (1–12), default 1, so partly used sheets can be reused.
- **Printed state in `<root>/_VINYL/printed.json`** (a list of IDs), written after the print dialog is closed. `window.print()` cannot tell whether the user cancelled, so the view asks "Did it print?" before marking. The file lives with the library, like the drafts.

## Risks / Trade-offs

- [The sheet's real margins differ from the centred assumption] → the test page prints outlines on plain paper to compare against a sticker sheet; the two margin values are constants to adjust after that test.
- [The printer scales the page ("fit to page")] → the view tells the user to print at 100%; the test page shows if they did.
- [Text at 6 pt is hard to read] → that is the floor; below it the record continues on the next sticker.
- [A vinyl file renamed without its prefix disappears from the list] → same assumption as ID allocation in add-vinyl.

## Migration Plan

New view only; nothing existing changes. Reprint stickers for existing records whenever convenient.

## Open Questions

- Exact page margins of the sticker sheets; settled with the first test print, only two constants change.
