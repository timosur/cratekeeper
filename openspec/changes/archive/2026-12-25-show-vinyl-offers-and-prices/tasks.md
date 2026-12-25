# Tasks

## 1. Prices from Bandcamp

- [x] 1.1 Verify what design.md marks "(unverified)" before building on it. The user runs the API requests with their own token, so that it isn't shown to anyone: search with `artist`, `track`, `format=Vinyl`; a release with `curr_abbr=EUR` compared with the site's price; the rate limit header. Verify by correcting design.md and, if the behavior differs, the spec
- [x] 1.2 Add `bandcamp_price` to `intake/bandcamp.rs`; verify with Rust tests on a trimmed real page: price and currency read, 0, only the album has an offer, unreadable page, invalid currency or price; other hosts and `http` refused without a request, a redirect not followed
- [x] 1.3 Allow the command for phones in `phone/calls.rs` and `src/phone/backend.ts`; verify with the existing list tests and one that a phone's address outside `bandcamp.com` is refused
- [x] 1.4 Ask for the price of a matched track in `session.ts` and show the "MP3: …" line; verify with frontend tests: £1.00, 0, no price, and a failed price keeps the link and the lookups going
- [x] 1.5 Document the Bandcamp price in `README.md`; verify that labels match the app and `npm run check` passes

## 2. Vinyls from Discogs

- [x] 2.1 Add `intake/vinyl_offers.rs` with `vinyl_candidates`, `vinyl_offer` and `vinyl_price`; verify with Rust tests on trimmed answers: at most three IDs, tracks with their own and the release's artists, price, none for sale, 404 as nothing, an error without the token in it
- [x] 2.2 Allow the three commands for phones; verify with the list tests in `phone/calls.rs`
- [x] 2.3 Make the queue in `session.ts` run per shop and add the Discogs run with its pause; verify with frontend tests: match in the tracklist, other remix or artist not shown, sold-out first pressing, none for sale, skipped release, progress, stop and "Continue" at the same track, one shop's failure leaves the other running, new playlist drops the rest, no request without a token, start once there is one, no new request after returning to the screen
- [x] 2.4 Add the two marketplace links to `shops.ts` and the opener pattern; verify with frontend tests for both addresses, including `&`, `#`, `?` and quotes
- [x] 2.5 Add the "Vinyl: …" line, the button, the progress and stopped lines, and the token note for Mac and phone, with the button group wrapping; verify the texts with frontend tests
- [x] 2.6 Document vinyls in `README.md`: worldwide price, German filter in the browser, token, duration, and what a paired phone can look up. Add the new file to `AGENTS.md`. Verify that labels match the app and `npm run check` passes

## 3. Manual checks

- [ ] 3.1 Manual: load a playlist in Electronic and in Commercial: several vinyls and prices agree with the pages they open, and the Discogs page shows only copies that ship from Germany
- [ ] 3.2 Manual: remove the token in Keychain Access (entry `cratekeeper`, account `discogs`), open Get music, save it again under Add vinyl and return: the note goes and the check starts. The same with a wrong token saved: the check stops with "Discogs rejected the token", a search under Add vinyl shows the field, and after saving the right one the check goes on when you return
- [ ] 3.3 Manual: go offline during the check: both shops stop with their reason, and "Continue" finishes each once online
- [ ] 3.4 Manual: search a release under Add vinyl while the Discogs check runs: both work
- [ ] 3.5 Manual: the rows at 960 px width and on a phone, held upright and sideways, in light and dark mode, with a long release title; the buttons are reachable by keyboard
- [ ] 3.6 Manual: on a phone, the offers open in the browser and the playlist is still there on return
