# Design

## Context

`session.ts` runs one queue of Bandcamp lookups over the tracks the library lacks. `intake/bandcamp.rs` asks Bandcamp's search box, whose answer has no price. `vinyl/discogs.rs` has the token, `discogs_get` with retries, and `join_artists`. Matching is `sameTrack` in `match.ts`.

What was tried on 2026-12-25:

| Point | Result |
|---|---|
| Bandcamp track page | 200. Its `<script type="application/ld+json">` has `inAlbum.albumRelease[]`; the entry whose `@id` is the page's address has `offers.price` and `offers.priceCurrency` (seen: GBP 1.0, USD 2.5, 0.0). Read on 7 pages. |
| Discogs shop pages | 403 with a bot check, for `/sell/release/<id>` and an unofficial shop API; the RSS feed also 403 |
| Discogs API without a token | 401 for search, releases and `/marketplace/stats/<id>` |
| Beatport search page | 403 with a bot check |

Tried with the user's token on the same day:

- `/database/search` takes `artist`, `track`, `format=Vinyl`, `type=release` and `per_page`. `track` finds records by their tracklist, but loosely: "Baby" also finds a record with "Baby Plastic Salad", so the tracklist has to be checked.
- `/releases/<id>` has `tracklist`, `lowest_price` and `num_for_sale`. Its `lowest_price` ignores `curr_abbr` (the same number for EUR and USD) and names no currency, so it isn't used.
- `/marketplace/stats/<id>?curr_abbr=EUR` has `num_for_sale` and `lowest_price` as `{"value": 22.0, "currency": "EUR"}`, or `null` when none is for sale. It honours `curr_abbr`.
- 60 requests a minute (`x-discogs-ratelimit`). A missing release answers 404.

`/sell/release/<id>?ships_from=Germany` and `/sell/list?q=…&format=Vinyl&ships_from=Germany` can't be tried by a program; whether they filter in the browser is a manual check (unverified).

## Goals / Non-Goals

**Goals:** reuse the lookup queue and the matching rule; a failing shop never affects the other; no address from a phone is requested unchecked.

**Non-Goals:** caching results across restarts; a general shop interface.

## Decisions

**Three Discogs commands, matching stays in TypeScript.** `vinyl_candidates(artist, title)` returns up to three release IDs from the search. `vinyl_offer(id)` returns the release's title, its tracks with artists, and the copies for sale, or nothing when Discogs answers 404. The session asks for the candidates one by one until one passes `sameTrack` and is for sale; otherwise the first match counts as "none for sale". Search results name only the release, so the tracklist has to be read to avoid false matches. Matching in Rust would duplicate `match.ts`. Taking the cheapest of all pressings would cost more requests per track for little gain.

IDs are numbers, so a phone can't shape the path. The release says whether copies are for sale; the price in euros comes from `/marketplace/stats/<id>`, one more request (`vinyl_price(id)`), only for the release that is shown.

**The price is a separate Bandcamp command.** `bandcamp_price(url)` runs only for the hit that matched. It accepts an address only through the existing `direct_link` check, does not follow redirects (a Bandcamp page can redirect to an artist's own domain), and reads at most 2 MB. The currency has to be three capital letters and the price a finite number of 0 or more, since `Intl.NumberFormat` throws on anything else. Any failure means "no price" and doesn't stop the queue: the link is the main result.

**One queue function, two runs.** The loop in `session.ts` becomes a function that takes what to do per track, and runs once for Bandcamp and once for Discogs, each with its own `checking`, `stopped` and "Continue". They run side by side, so the slower Discogs check doesn't delay Bandcamp.

**Discogs is paced.** The session leaves at least 1.2 s between two Discogs requests, about 50 a minute, which leaves room for Add vinyl. 100 missing tracks with up to five requests each take at most about 10 minutes, usually less. The pause is passed to `createSession`, so tests don't wait. If the limit is hit anyway, `send_retrying` waits and then the check stops with "Continue".

**Token.** `MusicPage` asks `vinyl_has_token` each time the screen is shown, like the missing tools, and passes it to the session, which starts the queue once there is one.

**Phone.** The four commands join `look_up`, `reads_only` and the allowed list in `phone/calls.rs`, and `READS` in `src/phone/backend.ts`. They take only a text, a number, or an address that is checked.

**Layout.** Prices are one or two lines under the artists in the row's first column, in the style of the artists line: "MP3: …" and "Vinyl: …". A long release title is cut with an ellipsis; the price is not. The Discogs button follows "Search Google"; like the others it is a plain button in tab order, without a hotkey. Below a window width of 1400 px the group moves to a full-width line of its own under the track, instead of squeezing the title or wrapping into three lines at the minimum width of 960 px; on the phone the existing two-column grid takes it. Progress and "stopped" lines repeat Bandcamp's, one per shop. There is no placeholder while a price is loading.

**Opener.** `capabilities/default.json` gets `https://www.discogs.com/sell/*`, nothing wider.

Nothing is written to disk, so there is nothing to undo or to be left halfway.

## Risks / Trade-offs

- [The worldwide price is read as the German one] → "worldwide" is in the line itself, and the README explains it.
- [Discogs' `track` search misses records] → "Search Discogs" stays on every unmatched track.
- [Only three candidates are checked, so a pressing for sale can be missed] → accepted; it keeps the check within the rate limit.
- [Bandcamp changes its page] → prices disappear, links stay.
- [Two queues on a phone make more kept answers, and only 100 are kept, so the answer to an earlier change can drop out sooner after a lost connection] → the phone already says "The connection was lost. Check the list before you try again."; the action itself is not affected.
