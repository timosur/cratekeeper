# Design

## Context

See proposal.md for the motivation. Sort lists whatever is in the incoming folder, so this change only has to put complete files there.

Tried on 2026-12-24:

| Service | Result |
|---|---|
| `https://open.spotify.com/embed/playlist/<id>` | 200 without login, with the app's own user agent. `<script id="__NEXT_DATA__">` holds JSON; `props.pageProps.state.data.entity` has `name` and `trackList[]` with `title`, `subtitle` (artists joined by a comma and U+00A0), `duration` (ms) and `entityType`. |
| Same, long playlists | At most 100 tracks (playlists of 150 and 200). `https://open.spotify.com/playlist/<id>` has the real length in `<meta name="music:song_count" content="200">`. |
| Same, unknown ID | HTTP 200, but `props.pageProps.status` is 404 and there is no `state`. |
| Bandcamp `POST https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic` | JSON body `{"search_text", "search_filter": "t", "full_page": false, "fan_id": null}`. Answers with `auto.results[]`: `name`, `band_name`, `item_url_path` (full URL). 25 requests in a row took 11 s, none refused. Some artists' URLs are on their own domain (`music.amontobin.com`). Many results are bootlegs by others. |
| Beatport search page | 403 with a Cloudflare challenge. By web search, API access is for approved partners only. |

Also checked: a playlist the user regards as private came back with its tracks, so some private playlists load by link too. The "doesn't show this playlist" message covers whatever Spotify answers without a track list. Beatport's `/search/tracks?q=` lists tracks in the user's browser.

## Goals / Non-Goals

**Goals:** never have an incomplete file where a scan can find it.

**Non-Goals:** a general shop or source interface, and storing playlists.

## Decisions

**Spotify through the embed page.** Decided by the user over the official API, which needs Premium, a registered app and probably a login. The ID is taken from the pasted text (22 letters or digits after `playlist/` on `open.spotify.com`, or after `spotify:playlist:`), and the request URL is built from the ID alone, so pasted text never chooses the host. The JSON is cut out between the script tags; that needs no HTML parser. The second page, for the length, is requested only when exactly 100 entries came back (counted before episodes are dropped), and its failure is not an error.

**Beatport is a link.** Getting around the Cloudflare challenge or borrowing the client ID of Beatport's own docs page was rejected: both go against the site's wishes and break without notice.

**Google is a link too.** On 2026-12-24 its result page came back without results and asked for JavaScript, and its Custom Search API is reported as closed to new customers and ending on 2027-01-01. A paid search API (Brave) would need a key per user, and a missing hit would prove nothing. The query uses no quotes, because shops write titles differently ("Domino - Space 92 Remix", "Domino (Space 92 Remix)"). Punctuation in artist and title becomes spaces, so nothing acts as a search operator. The opener already allows `https://www.google.com/search*`.

**Bandcamp from Rust, one track per call, sequenced in React.** A command per track gives progress and stopping for free. The client retries 429, 5xx and timeouts like `discogs_get`. A counter identifies the current playlist, as `libraryLoadRef` does, so late answers are dropped. Results whose URL is not `https` on `bandcamp.com` or a subdomain, checked on the parsed host, are not linked directly.

**One matching rule for library and Bandcamp**, in `src/screens/music/match.ts` without React or Tauri:

- Title: lower case, accents removed, everything but letters and digits of any script becomes a space. `(feat. …)`, "Original Mix", "Extended Mix" and "Radio Edit" are dropped first, and "Extended Remix" is read as "Remix" (Bandcamp sells "Domino (Space 92 Extended Remix)" where Spotify has "Domino - Space 92 Remix"). Titles must then be equal and not empty.
- Artist: Spotify's artists are split at comma + U+00A0, so "Tyler, The Creator" stays whole. One of them must appear as whole words in the other side's artist.

Bandcamp is asked with the first artist only; a track sold under another one may be missed, and "Search Bandcamp" stays.

Fuzzy matching was rejected: a wrong "In library" makes the user skip a track. A missed match only shows a button too many. The library side is `data.library` (MP3s with location) plus `data.tracks` (incoming, all formats), which are already loaded.

**File name.** `vinyl_file_name`'s character replacement becomes a shared function.

**Add files copies, it doesn't move.** Downloads stay as a second copy, and nothing outside the library changes. The first half of `move_across_disks` (partial copy, sync, check, rename) becomes its own function and is used here. Each file succeeds or fails on its own. "Already in this library" compares canonical paths.

**Showing new tracks without `refresh`.** `refresh` sets the selection to the first track, which would interrupt playback on Sort. Both commands return the `TrackInfo` of what they added; it is appended to `data.tracks`. The new selected index comes from a pure function next to `indexWithout`: apply the current search and order with `filterTracks` and find the selected path. The list's current search and order are put next to `shownTracksRef` in the context for this. `usePlayer` depends on the selected path only, so playback goes on. `loadLibrary` then updates Library and the marks. If the library was switched meanwhile, only `onToast` reports, as in `moveToOtherLibrary`.

**Opening pages.** `openUrl` from the installed opener plugin, with three new allowed patterns: Beatport search, `bandcamp.com/search` and Bandcamp subdomains. The plugin matches with globs, where `*` also matches `/`, so the host check in Rust is what decides about Bandcamp links. Queries go through `URLSearchParams`.

**Screen.** `src/screens/music/MusicPage.tsx`, following `VinylPage`: `page-head` with "Get music" and "Add files…" on the right, the missing-tools notice, then a form with the link field and "Load". Below it the playlist name, "N of M not in the library", the 100-track note and the Bandcamp progress.

- Empty: "Paste the link of a public Spotify playlist to see which tracks you still need." Playlist without tracks: "This playlist has no tracks."
- Loading: the button reads "Loading…" and is disabled. Errors go to the status bar as on other screens and stay visible there.
- Keyboard: `⌘7`; Enter loads; everything is a button in tab order. No single-key shortcuts, so nothing collides with typing.
- Like Sort, the page stays mounted and is hidden, so list and lookups survive a change of screen. The last link is in `localStorage`.

**Interrupted, and undo.** Nothing existing is changed or replaced, so there is no undo step. An unwanted track is deleted on Sort, which moves it to the trash.

## Risks / Trade-offs

- [Spotify or Bandcamp change their undocumented pages] → Clear message; Add files, Beatport and Google don't depend on them. Parsers are tested against saved samples.
- [Bandcamp misses tracks a label sells under its own name] → "Search Bandcamp" stays on every track without a hit.
- [Files without artist and title tags aren't recognised as in the library] → Accepted; the marks are a hint and lock nothing.
- [Up to 100 Bandcamp requests per playlist] → One at a time, only for missing tracks, stopping when refused.
