---
name: complete-change
description: Complete an implemented OpenSpec change. Squash its WIP commits, archive the change, push the branch and open or update a pull request. Run after /implement-change and after trying the change in the app.
argument-hint: <change-name>
disable-model-invocation: true
---

Change: `$ARGUMENTS`

This rewrites local history and publishes the result. Ask with `AskUserQuestion` before the squash, the push and the pull request. Never merge the pull request.

## 0. Preflight

1. Resolve the change: `openspec status --change "<name>" --json`. Without a name, run `openspec list --json` and ask.
2. `git status -sb`: stop if HEAD is detached, on `main`, or the tree is not clean.
3. Read BASE, branch and status from `openspec/changes/<name>/review-log.md`. Stop if HEAD is on another branch or BASE is not an ancestor of HEAD. If the status is not `done`, show the open findings and ask "Complete anyway" / "Stop". Without a ledger, ask for BASE.
4. Open tasks: stop if any is not a manual check. For open manual checks, ask which ones the user has done. Tick those; the rest go into the pull request under **Not verified**. Commit as `wip(<name>): manual checks`.
5. `git log --oneline BASE..HEAD`: if a commit doesn't start with `wip(<name>)`, show it and ask whether to fold it into the squash or stop.

## 1. Squash

1. Write the message: subject `<type>: <summary>` (see `AGENTS.md`, at most 72 characters), two to five lines on what changed and why, then the attribution lines from the session's system reminder.
2. Show it and ask: "Squash with this message (Recommended)" / "Change the message" / "Stop".
3. Note the old HEAD and tell the user its SHA, then `git reset --soft BASE` and `git commit -F <message file in the scratchpad>`.
4. `git diff <old HEAD> HEAD` must be empty.

## 2. Archive

1. Run the `openspec-archive-change` skill for the change, including the sync of its delta specs into `openspec/specs/`.
2. `openspec validate --all --strict` must pass.
3. Commit: `docs: archive <name> (OpenSpec)` with the attribution lines.

## 3. Rebase and check

1. `git fetch origin main`. If `origin/main` is not an ancestor of HEAD, ask "Rebase onto origin/main (Recommended)" / "Continue without". Resolve a conflict only when both intentions are clear; otherwise ask.
2. Run `npm run check`. Stop if it fails.

## 4. Push and pull request

1. Write title (the squash subject) and body to the scratchpad:
   - **Summary**: what changes for the user, and the OpenSpec change name
   - **Evidence**: checks and tests that ran, with counts; screenshots if the user has some
   - **Not verified**: open manual checks and open or deferred findings
   - **Risk**: what could happen to music files, tags or `master.db`, and whether it can be undone
   - the attribution line from the session's system reminder
2. Show both and ask: "Push and open the PR (Recommended)" / "Change it" / "Stop".
3. Push with `git push -u origin <branch>`. If the remote branch exists with other history, ask first, then use `--force-with-lease=<branch>:<remote sha>`, never `--force`.
4. `gh pr create --base main --title … --body-file …`, or `gh pr edit` if one is open. `gh pr view --json headRefOid,url` must match `git rev-parse HEAD`.

## 5. Report

The pull request URL, what is not verified, and the next steps: wait for CI (`gh pr checks --watch`), then the user merges. Releasing is separate (`README.md`, "Releasing").
