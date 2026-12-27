# Tasks

## 1. Genre pages

- [x] 1.1 `genrePage` in `src/shared/tracks.ts`, with tests in `tracks.test.ts`: 12 genres give 9 on the first page of two; page 2 starts with the tenth genre and its fourth slot is empty; past the last page comes the first; before the first comes the last; nine genres are one page whatever page is asked for; a page that no longer exists shows existing genres; no genres are one empty page.
- [x] 1.2 `SortPage.tsx` keeps the page and passes its slots to the pads, digits and `Enter`; `G` shows the next page. The phone still gets every genre.
- [x] 1.3 `GenrePads.tsx`: "Page 1 of 2" and the buttons "Previous genres" and "Next genres", only with several pages, wrapped in `keepKeyOnButton`. `Deck.tsx` lists `G` in the hotkeys with several pages.
- [x] 1.4 `docs/guide.md`: the Sort section and the hotkey table (`1`–`9`, `Enter`, `G`). `npm run check` passes.

## 2. Manual checks

- [ ] 2.1 Manual: in a temporary library with 12 genres, press `G`, then `1`, and `Enter` on page 2; the track lands in the tenth genre and page 2 stays. `4` on page 2 moves nothing, and pads 4 to 9 say "Empty". `G` on page 2 shows page 1. `G` typed in the search field does not change the page. Page 2 is still shown after a visit to Library.
- [ ] 2.2 Manual: "Previous genres" on page 1 shows page 2, also without a selected track. `Enter` on a focused page button changes the page and moves no track.
- [ ] 2.3 Manual: remove three genre folders while page 2 is shown and rescan; the nine genres are shown, without page row and without `G` in the hotkey line. Create a tenth genre: page 1 stays. The same after pressing `G` with nine genres.
- [ ] 2.4 Manual: look at the page row in light and dark at 960 px width, in Electronic and Commercial, and at the phone's Sort screen, which has no pages.
