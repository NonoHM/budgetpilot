---
name: start-session
description: Use when a BudgetPilot thread or session starts or resumes, before its first change, and when it ends (merged, stopped, or usage low) to write the RESUME HERE block the next one starts from.
argument-hint: '[what this session is for]'
allowed-tools: Bash(bash .claude/skills/start-session/scripts/state.sh)
---

# Start a session

State below, read at load. Snapshot: re-read before acting on any line.

!`bash .claude/skills/start-session/scripts/state.sh`

Owner's note: $ARGUMENTS

## Before any work

1. **Reconcile.** Each branch the RESUME HERE block names: worktree HEAD = remote = SHA recorded,
   tree clean. Mismatch = first line of first report.
2. **UNCOMMITTED worktree = possible open break.** A break in new uncommitted code is an ABSENT line:
   no diff read finds it. Ask the owning session, or read the break runner's restore copy; else save
   a patch, reset to pushed HEAD, re-apply under fresh red and breaks. Never clear from a diff alone;
   never delete a worktree you did not create.
3. **What moved since.** Open PRs and main's runs above, `gh issue list` for new issues. Tracker is
   authoritative. Cloud session: `gh issue` and `gh pr` are refused (GraphQL); the REST calls are in
   the `plan-work` skill's `github.md`, and a write the agent hook refuses goes in the report. Then the
   **lessons** of past sessions, in the place `ship` step 12 names.
4. **One piece**, the first line that applies:
   1. what the owner's note names;
   2. a **blocker**: a bar item (AGENTS.md « Security boundaries ») that someone met or you
      reproduced, or a defect that stops the next feature. Two in a row at most, read from main's
      last merges; then a feature, and a third blocker is named to the owner in one line;
   3. the block's next step, else the next item of the open « Release <x>: scope » issue, features
      before fixes.

   Every other defect waits for the one batch of small fixes after the release, however many are open:
   an audit's list is not a plan. Nothing left in the scope: say so and stop, never go looking for
   defects. One piece per sitting, merged by its end if possible. Max two implementation sessions:
   `sonnet` tier 1-2, `opus` tier 3 and contradiction passes.

   To sort issues, or open or close a release: the `plan-work` skill. Where it differs, AGENTS.md and
   the order above win.

5. **Tier in the first message, before work**, with its clause from AGENTS.md « How much rigour a
   change earns ». Found wrong later: report it, never raise it silently.
6. **Skill for the job**: every piece of code goes through `ship`, whose checklist is the working
   order; `plan-chantier` (a plan), `walk` (a browser check). Load the skills the block's **Skills**
   line names. Decide the reversible yourself (same AGENTS.md section, last paragraph); stop only
   where it says.
7. **Anything worth keeping goes to `docs/superpowers/<date>-<slug>/` from the start** (scripts,
   pass reports, research, keys); the scratchpad is throwaway and a crash deletes it. Never create a
   git worktree in a scratchpad.
8. **Read the owner's note for what it asks.** A question gets an answer from what is already known,
   not an audit. A « yes » to a message with two options is asked again.

## While working

- Report per PR, one screen: PR and state, what it closes and does NOT, gate figures as read, what is
  left. Detail in the PR body, not chat.
- Explain a change as before/after, in integrity, confidentiality, availability terms. An issue
  number, a code name or a tool name always comes with what it is for, in plain words.
- A long run says what is running and how long it should take, then its state: silence reads as
  stuck. The same step failing three times is a reason to stop and change approach.
- « Stop cleanly » means finish the current item and start nothing.
- A figure carries the command that re-derives it; an estimate carries its method in the same
  sentence.

## Ending the session

When the piece merges, the owner stops, or usage runs low:

1. All branches pushed, trees clean, no break in any file; name any break in flight.
2. New block at the top of the plan's status section: `#### RESUME HERE (<date>, <why stopped>)` with
   **Verify first**, **Merged** (PR, SHA), **In flight** (branch, pushed SHA, left, next step),
   **Next**, **Skills** (the ones the next piece needs), **Filed**. No `/tmp` path in it. No plan file: create one under `docs/superpowers/` (gitignored). What must
   survive a clone goes in an issue.
3. The lessons, `ship` step 12, even when nothing merged.
4. The closing block from `ship` step 11. Prefer `/clear` plus this block over `/compact`.
