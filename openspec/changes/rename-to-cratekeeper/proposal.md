# Proposal

## Why

The app is about to manage vinyl records (Add vinyl, stickers) as well as sorting digital tracks, so "Genre Sorter" no longer describes it. Renaming now, before the vinyl features land, keeps release notes, README and the GitHub repo under one name from the start.

## What Changes

- The app's user-visible name becomes **Cratekeeper**: app bundle (`Cratekeeper.app`), dock and window title, header in the UI, `.dmg` file names, GitHub release names and the README.
- The Tauri `identifier` (`timosur.genre-sorter`) stays unchanged, so the remembered library root and theme carry over.
- The library scan keeps ignoring a copy of the app in the library root under both the old and the new name.
- `npm run export:app` installs `Cratekeeper.app` and removes an old `Genre Sorter.app` from `/Applications`, so there is only one app afterwards.
- The MusicBrainz user agent and the rekordbox XML product name say Cratekeeper.
- The GitHub repo is renamed to `cratekeeper` (GitHub redirects old links, including the old releases).

## Capabilities

### New Capabilities

- `app-identity`: the name the app shows, how it identifies itself to outside services, and what survives a rename (settings, ignored app folders in the library).

### Modified Capabilities

None (no specs exist yet).

## Impact

- `src-tauri/tauri.conf.json` (`productName`, window title), `index.html`, `src/App.tsx` (header), `package.json` (`name`, `export:app`).
- `src-tauri/src/lib.rs`: `SKIP_TOP_LEVEL`, MusicBrainz user agent, rekordbox XML product name, temp-file prefixes in tests.
- `.github/workflows/release.yml` (`releaseName`), `README.md`.
- GitHub repo settings (manual rename) and the local git remote URL.
- No change to the library layout, the rekordbox database or tags in files.
