# Proposal

## Why

Get music shows where a missing track can be bought as a file, but not whether it exists on vinyl, nor what either costs. Comparing them means opening Bandcamp and Discogs for every track.

## What Changes

- After a playlist is loaded, every track that is not in the library is also looked up on Discogs. A match is a vinyl release whose tracklist has the track by one of its artists.
- A matched track shows the release, its lowest price in euros **worldwide** and the number of copies for sale. "Vinyl in Germany" opens that release's offers on Discogs in the browser, filtered to copies that ship from Germany.
- Without a match, "Search Discogs" opens Discogs' marketplace search for the track, filtered to vinyl that ships from Germany.
- A track found on Bandcamp shows its price, in the currency of its page.
- Without a Discogs token the vinyl lookup is left out and the screen says where to enter one.

Limits set by the shops, tried on 2026-12-25:

- **No German price in the app.** Discogs' shop pages refuse automated requests (403), and no way to list offers by the seller's country was found in its API. The price shown can therefore belong to a copy from another country, and there may be no copy in Germany; the label says "worldwide".
- **No Beatport price.** It was asked for, but Beatport's search answers automated requests with 403 (a bot check), and its API is for partners only. "Search Beatport" stays a plain link.

Out of scope: working around either bot check, buying or adding to a cart or wantlist, shipping costs, condition of copies, currency conversion, other vinyl shops, looking up tracks the library already has, comparing all pressings, starting a vinyl draft from a result.

Electronic and Commercial behave the same: the lookups depend only on which tracks the active library lacks. No music file, tag or `master.db` is touched.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `track-intake`: adds the vinyl lookup on Discogs and the prices of vinyls and Bandcamp tracks; the results stay while the app is used.
- `phone-app`: Get music on the phone shows the same offers and prices.

## Impact

- Backend: `src-tauri/src/intake/bandcamp.rs` (price), a new `src-tauri/src/intake/vinyl_offers.rs` on top of `src-tauri/src/vinyl/discogs.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/phone/calls.rs`, `src-tauri/capabilities/default.json` (links to Discogs' marketplace).
- Frontend: `src/screens/music/` (`session.ts`, `shops.ts`, `MusicPage.tsx` and its styles), `src/phone/backend.ts`.
- Network: one more request to Bandcamp per track found there; up to four to Discogs per missing track, with the user's token.
- `README.md`, `AGENTS.md`. No new dependency.
