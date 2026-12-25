# Review log: add-auto-mix

- BASE: eaac828 (main plus the fix from `fix/phone-library-playback`, not merged on its own yet)
- Branch: feat/add-auto-mix
- Status: done

## Round 1 (2026-12-25)

- Implementer: 99cd964, 5dd884f, f379ec8; all tasks but the manual checks; `npm run check` passes (387 frontend, 292 Rust)
- Reviewed: eaac828...HEAD

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| B1 | plan | Blocking | design.md, "Try the audio first" | Two audio elements can't be lined up reliably: heard and reported position differ by -77 to +129 ms. Needs the user's choice between decoded tracks (pitch moves with the tempo) and plain crossfades | fixed (user chose decoded tracks, plan updated) |
| B2 | plan | Blocking | tasks.md 1.2 | The trial on a real iPhone hasn't been run; section 5 can't start | fixed (user moved the phone out of this change) |
| T1 | spec | Blocking | src/library/player.test.ts:142 | The phone test compares the relay with the element, so it can't fail | fixed (0ae9bf0) |
| D1 | spec | Blocking | README.md:52 | Nothing on what happens when rekordbox's library can't be read | fixed (0ae9bf0) |
| S1 | standards | P1 | src/library/deck.ts:69 | A replaced load is still decoded; quick Next uses over 1 GB | fixed (0ae9bf0) |
| T2 | spec | P1 | src/library/blend.ts:90 | No test for a second beatmatched blend from a changed rate | fixed (0ae9bf0) |
| T3 | spec | P1 | src/screens/library/libraryViews.ts:50 | No test that the track's length reaches the queue | fixed (0ae9bf0) |
| S2 | standards | P1 | src/library/output.ts:129 | playbackState stays "none" after adopting a paused track | fixed (0ae9bf0) |
| S3 | standards | P1 | src/library/output.ts:8 | The 15-minute limit is defined twice | fixed (0ae9bf0) |

Security: no findings.

Fix round: T1, D1, S1, T2, T3, S2, S3

Decisions:
- The playback fix isn't merged: its commit is cherry-picked under this branch, because the design builds on it.
- After the audio trial the user approved decoded tracks whose pitch moves with the tempo, on the Mac only.

## Round 2 (2026-12-25)

- Implementer: 0ae9bf0; `npm run check` passes (391 frontend, 292 Rust). Undoing the fixes for T1, T2, S1 and S2 one by one made their tests fail.
- Reviewed: 76ec3e0..0ae9bf0. Spec and security: no findings.

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| S4 | standards | P2 | src/library/deck.ts:72 | A decode that has started can't be cancelled, so pressing Next several times within half a second overlaps a few | deferred (matters when memory gets tight with long tracks; decode one at a time then) |

Fix round: none

Decisions: S4 is deferred, because the memory is freed as soon as each decode ends and only the wanted track is kept.
