---
name: implement-change
description: Implement an OpenSpec change autonomously, from the plan to an open pull request. An implementer agent writes the code, three reviewers (standards, spec, security) check it, findings are fixed round by round, then the change is squashed, archived, pushed and opened as a pull request. Run after /opsx:propose.
argument-hint: <change-name>
disable-model-invocation: true
---

Change: `$ARGUMENTS`

You are the orchestrator. You don't write production code. You delegate, verify, classify and keep the ledger. The agents are the user-level ones in `~/.claude/agents/`; if one is missing, stop and say so.

The run is autonomous and ends with a pull request URL. Starting this skill is the user's approval for the commits, the squash, the push of the change's branch and the pull request. Never merge it and never push to `main`.

- Don't ask the user anything. Only the preflight or a push that would overwrite foreign commits may stop the run, with the reason and what to do about it.
- Decide open questions yourself from the specs, the design, `AGENTS.md` and the code. If they don't settle it, take the option that can't lose or change user data, then the smallest one. Record it in the ledger under "Decisions"; the pull request lists it.
- If the plan turns out wrong in a detail, correct the artifact, run `openspec validate <name> --strict` and record it as a decision. If its goal or required behavior can't be met, that is a blocking finding you can't fix: go to step 6.

## 0. Preflight

1. Resolve the change: `openspec status --change "<name>" --json`. Without a name, take the only active change from `openspec list --json`; if there are several, stop and list them. Stop if artifacts are missing.
2. Working tree (`git status --porcelain`): only files under `openspec/changes/<name>/` may be uncommitted. Anything else: stop and name the files.
3. If `openspec/changes/<name>/review-log.md` exists, this is a resumed run. Check that HEAD is on the ledger's branch. Take BASE, the round, the decisions and the open findings from it and continue where it stopped: with status `stopped`, set it to `in-progress` and go to step 5; with status `done`, go to step 7. If the change is already in `openspec/changes/archive/`, continue in step 7 after the archive commit.
4. Fresh run: read the proposal, design, specs and tasks. Run `openspec validate <name> --strict`; stop if it fails. Show the goal, main decisions and open tasks in a few bullets and go on.
5. On `main`, run `git fetch origin main`, stop if local `main` has diverged from it, fast-forward if it is behind, then `git switch -c feat/<name>` (`fix/<name>` for a bug fix). On another branch than the change's own, stop.
6. BASE is the current HEAD. Create the ledger from the template and commit it with the plan: `wip(<name>): plan`.

Commit every later ledger update as `wip(<name>): review log`, before you spawn an agent: agents need a clean tree.

## 1. Implement

Spawn one `implementer` per numbered section of `tasks.md` with open tasks, one after the other. Fold a section of one or two small tasks into its neighbour. Skip "Manual checks". Pass:

- the change name, the iteration number, the section, the repository root as its worktree, and the context files from `openspec instructions apply --change <name> --json`
- "Tick a task in `tasks.md` once its verification passed; edit no other artifact."
- "End your report with one row per scenario of the ticked tasks: task | scenario | test name, or none."
- "Run `npm run check` before you report. Update `docs/guide.md` for what you built."

Handle the report:

- `BLOCKED`: decide as described at the top and send the answer to the same agent with `SendMessage`.
- A failed check, no commit, or missing scenario rows: send it back once. If it fails again, record what is missing as a blocking finding and go on.
- Take the task count from `openspec instructions apply`, not from the report.

## 2. Review

Range: `BASE...HEAD` in round 1, afterwards only what the last fix round changed. Spawn in parallel, each with the diff command, the commit list and all ledger rows:

- `standards-reviewer`: standards file `AGENTS.md`.
- `spec-reviewer`: the change's context files; `docs/guide.md` is the documentation to check.
- `security-reviewer`: `mode: find`; the threat model is in `AGENTS.md`. From round 2 on, skip it if only tests or docs changed, and note that in the ledger.

For each security finding, spawn a `security-reviewer` with `mode: verify`; drop findings below confidence 8 and record them as rejected.

A fix round under 20 changed lines, all in tests or docs, needs no reviewer: check the diff yourself and note it in the ledger.

## 3. Classify

Open the cited code for every critical, major or doubtful finding and for every fix that would change what is written, moved or deleted. Merge findings that describe the same defect. Then:

- **Blocking**: a requirement missing or wrong; a scenario without a test or manual check; an open task other than a manual check; a correctness bug, race or path to data loss; a verified security finding; a broken rule from `AGENTS.md`; `docs/guide.md` missing or wrong about what was built.
- **P1**: cheap to fix, in code this change touches.
- **P2**: real, but can wait. Say when it matters.
- **P3**: cosmetic.
- **Rejected**: false positive, with a one-line reason.

From round 2 on, a new finding below major in code the last fix round didn't touch is at most P2.

## 4. Gate (every round)

Show `| ID | Axis | Class | Where | Finding | Proposed action |`, sorted by class, and record it in the ledger. Don't ask which findings to fix:

- Blocking or P1 open: fix all of them in step 5. After 3 fix rounds, P1 alone no longer starts another round; defer what is left.
- Otherwise: go to step 6.

## 5. Fix round

Send all open blocking and P1 findings to the last implementer with `SendMessage`, or to a new one if it is gone: ID, file:line, problem, expected behavior and the test that proves it. Prescribe how to fix it only if you checked that against the code. Handle the report as in step 1 and go back to step 2.

If the same blocking finding is still open after 3 attempts to fix it, stop fixing it. When only such findings block, go to step 6.

## 6. Final check

1. Run `npm run check` yourself. A failure is a blocking finding: go back to step 5, within the same limit of 3 attempts.
2. Set the ledger status: `done` if nothing blocking is open, otherwise `stopped`. Commit it.
3. With status `stopped`, skip the squash, archive and rebase in step 7 and open the pull request as a draft, with the blocking findings at the top of its body. A later run can then continue from the ledger.

## 7. Pull request

Leave manual checks in `tasks.md` unticked: nobody has done them. They go into the pull request.

1. **Squash.** Every commit in `git log BASE..HEAD` must start with `wip(<name>)`; if one doesn't, skip the squash and say so in the report. Subject `<type>: <summary>` (see `AGENTS.md`, at most 72 characters), two to five lines on what changed and why, then the attribution lines from the session's system reminder. Note the old HEAD, then `git reset --soft BASE` and `git commit -F <message file in the scratchpad>`. `git diff <old HEAD> HEAD` must be empty; otherwise `git reset --hard <old HEAD>` and go on unsquashed.
2. **Archive.** Follow the `openspec-archive-change` skill. Its questions are answered: archive with the open manual checks, and sync the delta specs into `openspec/specs/`. `openspec validate --all --strict` must pass. Commit `docs: archive <name> (OpenSpec)` with the attribution lines.
3. **Rebase.** `git fetch origin main`. If `origin/main` is not an ancestor of HEAD, rebase onto it. Resolve a conflict only when both intentions are clear; otherwise `git rebase --abort`, open the pull request as a draft and name the conflict in it. After a rebase, run `npm run check` again. If it fails and one fix round doesn't solve it, open a draft that says so.
4. **Push.** `git push -u origin <branch>`. If the remote branch has other history, overwrite it only if its commit is one this change pushed earlier (it is in `git reflog <branch>`), with `--force-with-lease=<branch>:<remote sha>`, never `--force`. Otherwise stop and report it.
5. **Open.** `gh pr create --base main --title <squash subject> --body-file <file in the scratchpad>`, with `--draft` where a step above says so. If one is open, use `gh pr edit`, and `gh pr ready` once nothing blocks. `gh pr view --json headRefOid,url` must match `git rev-parse HEAD`. Body:
   - **Summary**: what changes for the user, and the OpenSpec change name
   - **Decisions**: what you decided without the user, and changes to the plan
   - **Evidence**: checks and tests that ran, with counts
   - **Not verified**: the manual checks as a checklist, and open or deferred findings with when they matter
   - **Risk**: what could happen to music files, tags or `master.db`, and whether it can be undone
   - the attribution line from the session's system reminder

## 8. Report

The pull request URL first, and whether it is a draft and why. Then briefly: rounds, decisions, deferred findings, the old HEAD from the squash. Before merging, the user goes through the manual checks with `npm run tauri:dev` on a copy of some tracks, not the real library. A problem found there is fixed on the same branch with a regression test.

## Ledger template

```markdown
# Review log: <name>

- BASE: <sha>
- Branch: <branch>
- Status: in-progress | stopped | done

## Round 1 (<date>)

- Implementer: <commits>, tasks <n/m>, checks <summary>
- Reviewed: <range>

| ID | Axis | Class | Where | Finding | Status |
|----|------|-------|-------|---------|--------|

Fix round: <IDs sent to the implementer, or none>

Decisions: <question, what was decided and why, or none>
```

Status of a finding: `open`, `fixed (<sha>)`, `deferred (matters when …)`, `cosmetic` or `rejected (<reason>)`. Each round adds a section and updates older rows.
