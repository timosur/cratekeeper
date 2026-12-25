# Review log: full-app-on-phone

- BASE: 5c2fb4de203d65c0e9d74a1fcf0dc9d7bb7dca56
- Branch: feat/full-app-on-phone
- Status: done

## Round 1 (2026-12-25)

- Implementer, sections 1 and 2: 83b238f..1ae4768, tasks 8/39, `npm run check` passed (183 frontend, 179 Rust)
- Implementer, section 3 and the trash names: 65f0d38..0546db5, tasks 14/39, `npm run check` passed (187 frontend, 200 Rust)
- Implementer, section 4 and the shorter time for read results: 0b79c27..30a633f, tasks 18/39, `npm run check` passed (189 frontend, 201 Rust)
- Implementer, section 5: 8f1df86, tasks 21/39, `npm run check` passed (200 frontend, 202 Rust)
- Implementer, section 6: 197e69e..d37da2f, tasks 25/39, `npm run check` passed (208 frontend, 215 Rust)
- Seen once under load: the test `a_stalled_upload_is_given_up_and_frees_its_place` failed on its client's 5 s timeout; cause not confirmed. Given to section 7.
- Implementer, section 7 and unstable tests: 2cd208e..f3353a4, tasks 31/39 (the other 8 are manual checks), `npm run check` passed (217 frontend, 224 Rust), 24 of 24 Rust runs under load passed
- Reviewed: 0d74e0a...HEAD

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| S1 | Standards | Blocking | vinyl/snippets.rs:164 | A cut checks only the number of tracks and can replace another track's snippet for good | fixed (18b3978) |
| S2 | Standards, Security N4 | Blocking | vinyl/recording.rs:229 | Finish on a phone deletes the take the Mac is recording for that draft | fixed (18b3978) |
| S3 | Standards | Blocking | vinyl/drafts.rs:346 | A reused draft ID with an equal revision lets an old copy replace a new draft | fixed (18b3978) |
| S4 | Standards | Blocking | screens/vinyl/useDraft.ts:48 | Finish goes on after the save before it was refused | fixed (18b3978) |
| P1 | Spec | Blocking | library/libraryActions.ts:129, 143 | On Sort, a failure's message is replaced at once by "Loading audio" | fixed (18b3978) |
| P2 | Spec | Blocking | screens/vinyl/DraftList.tsx:36 | The open editor vanishes with typed text and no message when a phone finishes or deletes the draft | fixed (18b3978) |
| P4 | Spec, S6, Security N1 | Blocking | vinyl/recording.rs:210, phone/paths.rs:141 | After another folder was chosen, a phone's recording gives the old real path | fixed (18b3978) |
| P5 | Spec | Blocking | phone library switch | No test that switching on the phone leaves the Mac's library | fixed (18b3978) |
| P6 | Spec | Blocking | screens/vinyl/remote.test.ts:104 | No test that typed text stays when drafts change | fixed (18b3978) |
| P3 | Spec | Blocking | styles/base.css:142 | A phone held sideways gets the window's small buttons | fixed (18b3978) |
| S8 | Standards | Blocking | library/libraryActions.ts:573 | Undo that worked but whose reading failed says only that it failed; a second tap takes back another step | fixed (18b3978) |
| N3 | Security (confidence 6) | P1 | phone upload, moves.rs:480 | Free name check and rename of an added file without the lock: a phone can trigger both sides, a file could be replaced | fixed (18b3978) |
| S5 | Standards | P1 | vinyl/recording.rs:202 | An ended recording outlives its deleted or finished draft | fixed (18b3978) |
| S7 | Standards, P8 | P1 | phone/upload.rs:200 | Empty answer instead of "Too much at once. Try again in a moment." | fixed (18b3978) |
| S12 | Standards | P1 | phone/backend.ts:12, phone/calls.rs:479 | List of reading calls kept twice without a test that they agree; a change listed wrongly would be sent again | fixed (18b3978) |
| P9 | Spec | P1 | phone/calls.rs | Genre folder gone: "This track is not in the library." instead of the spec's texts | fixed (18b3978) |
| P10 | Spec | P1 | README.md:148 | Creating a genre is missing where the README says what Undo doesn't take back | fixed (18b3978) |
| S11 | Standards | P1 | shared/tracks.ts:200 | Comment above the wrong function | fixed (18b3978) |
| P7 | Spec | P1 | tasks.md 8.1, 8.5, 8.7 | Manual checks don't name the scenarios they cover | fixed (tasks.md, with this ledger) |
| S9 | Standards | P2 | moves.rs:602 | `delete_track` can delete for good; not called by the app, refused for phones, older than this change | deferred (matters when something starts calling it; remove it separately) |
| S10 | Standards | P3 | styles/shared.css:178 | `.conflict-dialog` has one user | cosmetic |

Security review: no finding at confidence 8 or above that is an exploitable vulnerability, so no verify run. N1 and N4 were confirmed in the code as S6 and S2.

Fix round 1: S1 to S5, S7, S8, S11, S12, P1 to P6, P9, P10, N2, N3

Decisions:

- Names in the trash: section 2 dropped the time from them (`x.mp3` instead of `x (1766650000000).mp3`). Decided to keep the time, for the phone too: once the trash was emptied, a name could be used again and an older undo step would move the wrong file. Given to the implementer of section 3.
- A duplicate whose copies are one file reached through a linked folder is refused, because trashing one would lose the track. Accepted as built.
- Known limit: closing a draft while a snippet is being cut and opening it again can give one "changed on another device" message. Nothing is lost. Accepted.
- Finished calls: 100 results for 10 minutes could hold hundreds of MB with a large library. Decided to keep the results of calls that only read for one minute after they finished; those of changes stay 10 minutes. Given to the implementer of section 4.
- `can_undo` is part of the scan's answer instead of a call of its own. Accepted.
- After a lost connection, a call that only reads may be sent again; changes never are. Accepted, the spec is about actions.
- On the phone, Sort says "Trash" and has Previous, Trash and Next fixed above the bar, as spec and design say; section 4 had left "Delete" in the page. Given to section 5.
- Get music and Add vinyl appear under "More" once their sections are built.
- The phone's track list has a search of its own, so typing doesn't change the shown track. BPM, key and time are under "Info". Accepted.
- Found, not part of this change: the match percentage of the year lookup probably never shows, because MusicBrainz sends a number. Named in the pull request.
- 1 GB is 1,000,000,000 bytes. A paired phone can fill the disk with files; accepted, because pairing is the trust boundary the user chose.
- The phone sends files with XMLHttpRequest, because fetch has no upload progress. Accepted.
- A phone sees and stops only recordings that a phone started; one of the Mac stays the Mac's. Accepted.
- Finish and Delete are refused while a phone records for that draft, so the take isn't lost. Accepted.
- A paired phone can record from any audio input of the Mac, the microphone included. It follows from the spec ("an audio input of the Mac"); named in `README.md` and in the pull request.
- On a small iPhone with long titles, stars and genres on Sort appear only after scrolling. The order is the design's; to be judged in manual check 8.1.
- On Sort, a failed delete on the Mac pauses the track instead of unloading it, so it still plays. Accepted.
- The phone's layout applies at `(max-width: 700px), (pointer: coarse)` instead of 700 px alone (P3), so a phone held sideways keeps 44 px buttons. The Mac's window is at least 960 px wide with a fine pointer and doesn't change. `design.md` corrected.
- A new draft gets `created` (milliseconds), and saving, cutting, finishing and deleting must name it (S3); a cut names its track as last saved (S1). Accepted.
- A phone's recording in a folder the Mac no longer uses ends the next time a phone asks for recordings (P4); its audio stays. Accepted.

## Round 2 (2026-12-25)

- Implementer: 18b3978 (the stopped implementer's uncommitted work, completed by a new one on the session's model because the configured one isn't available), `npm run check` passed (223 frontend, 236 Rust)
- Reviewed: 039a0e4..18b3978

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| R2-S1 | Standards | Blocking | vinyl/snippets.rs:171, draftSaver.ts:58, useDraft.ts:37 | The cut compares the whole track, so a title corrected on the other device refuses a recording's save, says nothing about where the audio is, and Finish then deletes the take | fixed (7cb0f40) |
| R2-S2 | Standards | Blocking | vinyl/recording.rs:224, finish.rs | A phone's recording that ended at its limit and wasn't stopped yet is deleted by Finish; README says its audio stays | fixed (7cb0f40) |
| R2-S3 | Standards | P1 | draftSaver.ts:57 | After a failed save, Finish repeats the old error instead of saving again | fixed (7cb0f40) |
| R2-P3 | Spec | P1 | library/libraryActions.ts:609 | A failed "Create genre" uses only the status line, which a read may replace | fixed (7cb0f40) |
| R2-P4 | Spec | P1 | phone/paths.rs:70 | Any missing top-level name now answers "Source file no longer exists." instead of "This track is not in the library." | fixed (7cb0f40) |
| R2-P1 | Spec | P1 | README.md:229 | `created` missing from the `draft.json` example | fixed (7cb0f40) |
| R2-S6 | Standards | P1 | screens/vinyl/remote.test.ts:120 | Test name claims more than it asserts | fixed (7cb0f40) |
| R2-P2, R2-P6 | Spec | P1 | design.md | Design said the window's recording behavior stays and gave only the width as the reason the Mac's look doesn't change | fixed (design.md, with this ledger) |
| R2-P5 | Spec | P1 | tasks.md 8.1 | Manual check didn't name "the same screen in the other library" | fixed (tasks.md, with this ledger) |
| R2-S4 | Standards | P2 | phone/calls.rs:480 | Asking for recordings, polled twice a second, also looks up both roots and ends stray recordings | deferred (matters if polling shows as load on large disks; ending is idempotent) |

Security round 2: no finding; N1 and N2 confirmed closed.

Fix round 2: R2-S1, R2-S2, R2-S3, R2-P1, R2-P3, R2-P4, R2-S6

Decisions:

- A cut names its track by the position last saved (R2-S1). Known limit: two tracks with the same or an empty position, such as two just added, can't be told apart, so a cut started while the other device reorders them could go to the other one. Accepted: it needs both devices to restructure new tracks at the same moment; positions are filled in from Discogs.
- Finish is refused while a recording for the draft has ended and wasn't stopped (R2-S2). The Mac doesn't show a phone's ended recording, so only the phone can stop or discard it, or a restart of the app clears it; its audio stays in the draft folder. Accepted, named in the pull request.

## Round 3 (2026-12-25)

- Implementer: 7cb0f40, `npm run check` passed (225 frontend, 238 Rust)
- Reviewed: 39c8bae..7cb0f40

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|
| R3-S1 (= R3-P3, rest of R2-S1) | standards/spec | Blocking | `src-tauri/src/vinyl/finish.rs:144`, `src/screens/vinyl/draftSaver.ts:77` | A whole-recording cut refused for another reason (position changed, disk full, track gone) leaves `source-N.wav` in the draft; Finish then removes the folder and the take with it | fixed (bbbb70f) |
| R3-S2 | standards | P1 | `src/screens/vinyl/draftSaver.ts:77` | "The audio is still in …" is added to "This draft no longer exists.", where the path is wrong | fixed (bbbb70f) |
| R3-S3 | standards | P1 | `src-tauri/src/vinyl/recording.rs:236` | The comment on `ended_too` names only the limit; a recording whose `ffmpeg` died counts too | fixed (bbbb70f) |
| R3-P1 | spec | P1 | `design.md:69` | Design said Delete is refused by an ended recording; code and README let it go ahead, audio to the trash | fixed (design.md, this commit) |
| R3-P2 | spec | P1 | `README.md:146` | README doesn't quote the ended-recording refusal, the Mac case, or that an `ffmpeg` that stopped early counts too ("ended at 60 minutes") | fixed (bbbb70f) |
| R3-P4 | spec | P1 | `README.md:223` | "A snippet is saved only for the track it was cut for" omits the accepted same/empty-position limit | fixed (bbbb70f) |
| R3-P5 | spec | P1 | `src-tauri/src/vinyl/recording.rs:240` | "Stop it or discard it first." names a "discard" that doesn't exist | fixed (bbbb70f) |

Security: 0 findings.

Fix round: R3-S1, R3-S2, R3-S3, R3-P2, R3-P4, R3-P5

Decisions: Finish moves any `source-*.wav` left in the draft's folder to `_BACKUP_ORGANIZE/_TRASH` instead of deleting it, rather than refusing Finish: it can't lose a take and doesn't block a user who has no use for it. design.md updated (R3-P1).

## Round 4 (2026-12-25)

- Implementer: bbbb70f, `npm run check` passed (225 frontend, 239 Rust, `ffmpeg` installed)
- Reviewed: cd5a328..bbbb70f (91 lines) by the orchestrator: the third and last fix round, small, and each change has a regression test that fails without it. Checked: the draft ID behind `_TRASH/draft-<id>` is validated (`valid_id`), an existing trash folder is never overwritten (`unique_candidate`), and a failed move removes only the MP3s this Finish wrote and keeps the draft. No reviewers spawned.

No new findings.

Final check: `npm run check` passed (225 frontend, 239 Rust).

Decisions: Finish now moves every `source-*` file left in a draft to the trash, also after cuts that worked, so the trash grows by the source audio of each finished draft until it is emptied.
