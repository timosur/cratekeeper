# Tasks

## 1. Rename in the app

- [x] 1.1 Set `productName` and the window `title` to "Cratekeeper" in `src-tauri/tauri.conf.json`, keeping `identifier` as `timosur.genre-sorter`; verify with `grep identifier src-tauri/tauri.conf.json`
- [ ] 1.2 Change `<title>` in `index.html` and the `<h1>` in `src/App.tsx` to "Cratekeeper"; verify the header and window title in `npm run tauri:dev`
- [x] 1.3 In `src-tauri/src/lib.rs`, add `Cratekeeper.app` and `cratekeeper` to `SKIP_TOP_LEVEL` (keep the old entries) and extend the `genre_sorter_bundle_is_not_a_genre` test to cover both names; verify with `cd src-tauri && RBXPORT_TEST=1 cargo test`
- [ ] 1.4 Change the MusicBrainz user agent and the rekordbox XML `PRODUCT Name` to Cratekeeper; verify by exporting the XML from the dev app and checking the `PRODUCT` line
- [x] 1.5 Rename the `genre-sorter-*` temp-file prefixes in `lib.rs` tests to `cratekeeper-*`; verify `cargo test` still passes

## 2. Build, release and docs

- [x] 2.1 Set `name` to `cratekeeper` in `package.json` and make `export:app` remove both `/Applications/Genre Sorter.app` and `/Applications/Cratekeeper.app` before copying `Cratekeeper.app`; verify by running `npm run export:app` and checking only `Cratekeeper.app` is left in `/Applications`
- [x] 2.2 Run `npm install` so `package-lock.json` picks up the new name; verify `git diff package-lock.json` only changes the name
- [x] 2.3 Set `releaseName` to `Cratekeeper ${{ github.ref_name }}` in `.github/workflows/release.yml`; verify with `grep releaseName .github/workflows/release.yml`
- [x] 2.4 Update `README.md`: title, screenshot alt text, release link to the `cratekeeper` repo, `Cratekeeper.app` in install and `xattr` steps, and one line telling updaters to delete `Genre Sorter.app`; verify with `grep -n "Genre Sorter" README.md` showing only that update line

## 3. Check the upgrade

- [ ] 3.1 Install the renamed build over an existing Genre Sorter install and confirm the library root and theme are kept and `Genre Sorter.app` is gone (spec: Settings survive the rename)

## Workflow follow-up

- Rename the GitHub repo to `cratekeeper` in its settings, then run `git remote set-url origin` with the new URL.
- Release as the next minor version, then archive this change.
