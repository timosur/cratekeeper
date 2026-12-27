# Proposal

## Why

The Sort screen on the Mac shows only the first nine genres by name. A tenth genre can be created, but no track can be sorted into it there.

## What Changes

- With more than nine genres, the Sort screen on the Mac shows them in pages of nine pads. `1`–`9` and `Enter` act on the page shown.
- Buttons for the previous and next page, and the hotkey `G` for the next one. Both wrap around at the ends.
- With nine genres or fewer nothing changes.

Electronic and Commercial behave the same; only the target folder differs, as today.

Out of scope: a hotkey for the previous page, choosing the order of genres, jumping to the page of a genre just created, and the phone, which already lists every genre.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `music-libraries`: adds how genres are paged on the Sort screen.

## Impact

`src/shared/tracks.ts`, `SortPage.tsx`, `GenrePads.tsx`, its CSS module and the hotkey line in `Deck.tsx`, all in `src/screens/sort/`, and `docs/guide.md`. No backend change, no new dependency.
