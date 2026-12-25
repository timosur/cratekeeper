# Review log: show-vinyl-offers-and-prices

- BASE: a4c05efa97055dfdcef2da132b97f8cb7312a2d3
- Branch: feat/show-vinyl-offers-and-prices
- Status: done

## Round 1 (2026-12-25)

- Implementer: 0337e8f (section 1), 03b1c4f (section 2), tasks 11/17 (the open 6 are manual checks), checks: build, lint, 255 frontend tests, rustfmt, clippy, 251 Rust tests pass
- Reviewed: a4c05ef...03b1c4f

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| R1 | Spec | Blocking | `MusicPage.tsx` `useHasToken`, `session.ts` `setToken` | After Discogs rejected the token, saving a new one and returning doesn't start the check: the token was and is "saved", so nothing changes. "Continue" helps. The README doesn't say where the field appears | fixed (989b2c9) |
| R2 | Spec | P1 | `vinyl_offers.rs` | No test checks that the search asks for vinyl and the price for euros | fixed (989b2c9) |
| R3 | Standards | P1 | `vinyl_offers.rs` `read_offer` | Reads the tracklist a second time beside `draft_from_release` | fixed (989b2c9) |
| R4 | Standards | P1 | `MusicPage.tsx` `useHasToken` | A failed call is an unhandled rejection | fixed (989b2c9) |
| R5 | Standards | P1 | `MusicPage.module.css` | `:nth-child(4)` breaks silently when a button is added | fixed (989b2c9) |
| R6 | Standards | P1 | `session.ts` | `discogs` names the paced request, the shop and the check state | fixed (989b2c9) |
| R7 | Standards | P3 | `vinyl_offers.rs` | `Price` is imported from the Bandcamp module | cosmetic |
| R8 | Standards | P3 | `phone/calls.rs` | `VideoArgs` now also serves the vinyl search | cosmetic |

Security review: no findings.

Fix round: R1 to R6

Decisions:

- Where to work: a worktree of its own, as another change is being implemented in the main checkout.
- Task 1.1, tried with the user's token: a release's `lowest_price` ignores the currency, so the euro price comes from `/marketplace/stats`. That is a fifth request per track at most. The two marketplace links can't be opened by a program and moved to manual check 3.1.
- Layout: below 1400 px the button group gets its own line; wrapping inside its column took three lines at 960 px. design.md corrected.
- A release whose price answer names no copies any more counts as sold out, and the next candidate is tried.

## Round 2 (2026-12-25)

- Implementer: 989b2c9 (fix round 1), checks: build, lint, 258 frontend tests, rustfmt, clippy, 252 Rust tests pass
- Reviewed: 989b2c9^...989b2c9

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| R9 | Standards | P2 | `session.ts` `TOKEN_REASONS` | The token messages are repeated from `vinyl/discogs.rs`, one also in `VinylPage.tsx` | deferred (matters when one of these messages is reworded: the check would then wait for "Continue" after a new token) |
| R10 | Standards | P3 | `vinyl_offers.rs` | The type `Send` has the name of Rust's trait | cosmetic |

R1 to R6 confirmed as fixed. Spec and security review: no findings.

Fix round: none

Final check (04f29fe, only plan files changed since): `npm run check` in its two halves, both exit 0, `ffmpeg` present

Decisions:

- With a token that is still rejected, each return to Get music sends one request and stops again. Accepted: it is what lets a new token take effect.
- Manual check 3.2 also covers a rejected token, and names Keychain Access, as the app has no button to remove one.
