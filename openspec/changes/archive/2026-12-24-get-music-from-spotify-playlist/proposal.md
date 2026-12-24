# Proposal

## Why

The user finds new music on Spotify, then looks up every track by hand in shops and moves the files into `00 New` in Finder. Cratekeeper starts only after that. It should take the playlist, show what is missing in the library and shorten the way to each file.

## What Changes

- New screen **Get music** (`⌘7`): paste the URL of a public Spotify playlist and see its tracks. Tracks already in the active library are marked with the folder they are in.
- Every missing track is looked up on **Bandcamp** automatically; a hit gets a **Buy on Bandcamp** button that opens it in the browser.
- Every track has a **Search Beatport** button that opens Beatport's search for it in the browser. Beatport blocks automated requests and gives its API only to partners, so the app can't tell whether Beatport has the track.
- Every track has a **Search Google** button that opens a Google search across several shops (Beatport, Bandcamp, Traxsource, Juno Download) in the browser.
- **Add files…** copies downloaded purchases into the incoming folder.

Electronic and Commercial behave the same: files go into the incoming folder of the active library, and only that library is checked for tracks the user already has.

**Out of scope:**

- Logging in to Spotify, private playlists, and tracks after the first 100 of a playlist. The app says when tracks are missing.
- Reading Google's results in the app, or paying for a search API to do so.
- Availability or prices on Beatport, buying inside the app, and watching the Downloads folder.
- Unpacking ZIP files.
- Remembering several playlists or following changes to them. Only the last URL is remembered.
- Searching the other library, and recognising sorted files that are not MP3s.

## Capabilities

### New Capabilities
- `track-intake`: getting digital tracks into the incoming folder: from a Spotify playlist over shops, and from files on disk.

### Modified Capabilities

None.

## Impact

- Rust: new `src-tauri/src/intake/` with the playlist, Bandcamp and Add files commands.
- React: new `src/screens/music/`, an entry in `SideNav`, the page and hotkey in `App.tsx`, matching rules with tests.
- `src-tauri/capabilities/default.json`: the app may open Beatport and Bandcamp pages.
- External: Spotify's public embed page and Bandcamp's search, both undocumented; `ffmpeg` as for vinyl.
- `README.md`, `AGENTS.md` (file table, untrusted sources).
- No new dependency.
