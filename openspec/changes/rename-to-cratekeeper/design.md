# Design

## Context

Settings (library root, theme) live in the webview's `localStorage`. macOS keys that storage by the Tauri `identifier` (`timosur.genre-sorter`), not by the product name. The Rust crate is already called `app`/`app_lib`, so no crate rename is involved.

## Goals / Non-Goals

**Goals:**
- Every user-facing occurrence of "Genre Sorter" becomes "Cratekeeper".
- An update keeps the user's settings and leaves one app in `/Applications`.

**Non-Goals:**
- Changing the Tauri `identifier`, the crate names or the library layout.
- An in-app updater or a notice about the rename.

## Decisions

- **Keep `identifier = timosur.genre-sorter`.** Changing it would move `localStorage` to a new, empty store and the user would have to pick the library root again. The identifier is never shown, so the old name there costs nothing. Alternative: copy the old store on first launch — more code for no visible gain.
- **Ignore both app names in the library scan.** `SKIP_TOP_LEVEL` gets `Cratekeeper.app` and `cratekeeper` next to the old entries, which stay because an old bundle can still sit in a library root.
- **`export:app` removes the old bundle.** It deletes both `/Applications/Genre Sorter.app` and `/Applications/Cratekeeper.app` before copying the new one. Users installing from a `.dmg` remove the old app themselves; the README says so once.
- **Repo rename by hand on GitHub.** GitHub redirects the old URL, so existing release links keep working. The local remote is updated with `git remote set-url`.

## Risks / Trade-offs

- [macOS asks again to allow the unsigned app because the bundle name changed] → README keeps the `xattr` command, now with the new path.
- [A `.dmg` user ends up with both apps] → README install step: delete `Genre Sorter.app` when updating.
- [rekordbox XML imported earlier shows the old product name] → harmless; rekordbox does not use it to match tracks.

## Migration Plan

1. Release the renamed app as the next minor version.
2. Rename the GitHub repo to `cratekeeper`, then `git remote set-url origin` locally.
3. Rollback: revert the commit; settings are unaffected either way because the identifier never changes.
