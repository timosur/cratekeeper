---
name: implement-change
description: Orchestrate the implementation of an OpenSpec change. An implementer agent writes the code, three reviewers (standards, spec, security) check it, and the user confirms the fix list every round until nothing blocking is open. Run after /opsx:propose, before /complete-change.
argument-hint: <change-name>
disable-model-invocation: true
---

Change: `$ARGUMENTS`

You are the orchestrator. You don't write production code. You delegate, verify, classify and keep the ledger. The agents are the user-level ones in `~/.claude/agents/`; if one is missing, stop and say so. Questions to the user go through `AskUserQuestion`.

## 0. Preflight

1. Resolve the change: `openspec status --change "<name>" --json`. Without a name, run `openspec list --json` and ask. Stop if artifacts are missing.
2. Working tree (`git status --porcelain`): only files under `openspec/changes/<name>/` may be uncommitted. Anything else: the user commits it or you stop.
3. If `openspec/changes/<name>/review-log.md` exists, this is a resumed run. Check that HEAD is on the ledger's branch. Take BASE, the round and the open findings from it and continue where it stopped. With status `done`, ask what the user noticed when trying the app, record each point as a blocking finding `U<n>` (axis User), set the status to `in-progress` and go to step 4.
4. Fresh run: read the proposal, design, specs and tasks. Run `openspec validate <name> --strict`. Summarize the goal, required behavior, main decisions and open tasks in a few bullets and ask: "Start implementation (Recommended)" / "Update the change first" / "Stop". For an update, suggest `/opsx:update` and stop.
5. On `main`, run `git fetch origin main`, stop if local `main` has diverged from it, fast-forward if it is behind, then `git switch -c feat/<name>` (`fix/<name>` for a bug fix). On another branch, ask whether the change belongs there.
6. BASE is the current HEAD. Create the ledger from the template and commit it with the plan: `wip(<name>): plan`.

Commit every later ledger update as `wip(<name>): review log`, before you spawn an agent: agents need a clean tree.

## 1. Implement

Spawn one `implementer` per numbered section of `tasks.md` with open tasks, one after the other. Fold a section of one or two small tasks into its neighbour. Skip "Manual checks". Pass:

- the change name, the iteration number, the section, the repository root as its worktree, and the context files from `openspec instructions apply --change <name> --json`
- "Tick a task in `tasks.md` once its verification passed; edit no other artifact."
- "End your report with one row per scenario of the ticked tasks: task | scenario | test name, or none."
- "Run `npm run check` before you report. Update `README.md` for what you built."

Handle the report:

- `BLOCKED`: ask the user, then send the answer to the same agent with `SendMessage`. If the plan has to change, suggest `/opsx:update` and stop.
- A failed check, no commit, or missing scenario rows: send it back once. If it fails again, show the user and stop.
- Take the task count from `openspec instructions apply`, not from the report.

## 2. Review

Range: `BASE...HEAD` in round 1, afterwards only what the last fix round changed. Spawn in parallel, each with the diff command, the commit list and all ledger rows:

- `standards-reviewer`: standards file `AGENTS.md`.
- `spec-reviewer`: the change's context files; `README.md` is the documentation to check.
- `security-reviewer`: `mode: find`; the threat model is in `AGENTS.md`. From round 2 on, skip it if only tests or docs changed, and note that in the ledger.

For each security finding, spawn a `security-reviewer` with `mode: verify`; drop findings below confidence 8 and record them as rejected.

A fix round under 20 changed lines, all in tests or docs, needs no reviewer: check the diff yourself and note it in the ledger.

## 3. Classify

Open the cited code for every critical, major or doubtful finding and for every fix that would change what is written, moved or deleted. Merge findings that describe the same defect. Then:

- **Blocking**: a requirement missing or wrong; a scenario without a test or manual check; an open task other than a manual check; a correctness bug, race or path to data loss; a verified security finding; a broken rule from `AGENTS.md`; `README.md` missing or wrong about what was built.
- **P1**: cheap to fix, in code this change touches.
- **P2**: real, but can wait. Say when it matters.
- **P3**: cosmetic.
- **Rejected**: false positive, with a one-line reason.

From round 2 on, a new finding below major in code the last fix round didn't touch is at most P2.

## 4. Gate (every round)

Show `| ID | Axis | Class | Where | Finding | Proposed action |`, sorted by class. If there is anything to fix, ask: "Fix blocking + P1 (Recommended)" / "Fix blocking only" / "Adjust (name the IDs)" / "Stop here". Write the decision to the ledger before acting on it.

## 5. Fix round

Send the approved items to the last implementer with `SendMessage`, or to a new one if it is gone: ID, file:line, problem, expected behavior and the test that proves it. Prescribe how to fix it only if you checked that against the code. Handle the report as in step 1 and go back to step 2.

After 3 fix rounds with blocking findings still open, stop and ask the user how to continue.

## 6. Finish

1. Run `npm run check` yourself. A failure is a blocking finding.
2. Set the ledger status: `done` if nothing blocking is open, otherwise `stopped`. Commit it.
3. Report: status, tasks, rounds, what was fixed, every deferred P2 with when it matters, and the open manual checks from `tasks.md`.
4. Next steps for the user: try it with `npm run tauri:dev` on a copy of some tracks, not the real library, and go through the manual checks. Problems: run `/implement-change <name>` again. All good: `/complete-change <name>`.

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

User decision: <option and adjustments>
```

Status of a finding: `open`, `fixed (<sha>)`, `deferred (matters when …)`, `cosmetic` or `rejected (<reason>)`. Each round adds a section and updates older rows.
