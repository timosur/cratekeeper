# Design

## Context

`SortPage.tsx` sorts the genres and cuts them to `SLOT_COUNT` (9). The pads, the digit keys and `Enter` all read that one `slots` array. The phone gets the uncut list.

## Goals / Non-Goals

**Goals:** every genre reachable by keyboard and mouse, with the pads, digits and `Enter` still reading one array.

**Non-Goals:** paging on the phone; remembering the page after a restart.

## Decisions

- **A pure `genrePage(genres, page)` in `src/shared/tracks.ts`** returns the nine slots, the page and the number of pages. It takes the page modulo the number of pages, which covers wrapping in both directions and a list that got shorter. `SortPage` keeps the page as state. Clamping instead would need separate code for wrapping.
- **`G` for the next page.** It is free on Sort and in the same place on every keyboard layout. `[` and `]` need Option on a German keyboard, `Tab` moves the focus, and the up and down arrows scroll. One wrapping key is enough for two or three pages; the button goes back.
- **The page stays after a move**, so several tracks can go into the same genres. The page number and the pad names show where a digit leads, and `⌘Z` undoes a move.
- **Layout:** in the row of the "Genre" heading, on the right: previous button, "Page 1 of 2", next button. Hidden with one page. The hotkey line in `Deck.tsx` gets `G` "genres" only with several pages. The page buttons stay usable without a selected track. `keepKeyOnButton` keeps `Enter` and `Space` on them, as in `Actions.tsx`, so pressing a focused button never moves a track.
- **States:** without genres, or while they load, there is one page of nine empty pads, as today. Paging makes no call, so it has no error state.

No file, tag or `master.db` handling changes.

## Risks / Trade-offs

- [A digit pressed with the wrong page in mind sorts into the wrong genre] → page number next to the pads, undo with `⌘Z`.
- [A new genre shifts the ones after it, possibly to another page] → same as today's shift between pads.
