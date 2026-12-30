import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `/start-session` injects what `state.sh` prints, so a wrong block reads as the state itself.
 * Driven through the real script in a throwaway repository with no remote: the network sections
 * print their « unavailable » lines, the sections under test do not touch the network.
 *
 * BREAK-CHECKED (2026-10-27), each clause alone, restored byte-identical (sha256): the heading
 * match put back to a plain mention reddens « heading, not mention » (the newer note wins and the
 * block is empty, so « /tmp » reddens with it); the prune removed reddens « prune » alone (the
 * `fatal` line returns); the /tmp warning disabled reddens « /tmp » alone.
 */

const script = fileURLToPath(
	new URL('../../../.claude/skills/start-session/scripts/state.sh', import.meta.url)
);
let repo: string;
let gone: string;

function git(...args: string[]) {
	const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
	if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
}

// The script bounds its network calls at 10 + 20 + 15 + 15 s, so one run may take up to a minute
// on a runner where they hang instead of failing fast. Each test waits as long as the spawn does.
const STATE_TIMEOUT_MS = 60_000;

function runState(path = process.env.PATH) {
	const r = spawnSync('bash', [script], {
		cwd: repo,
		encoding: 'utf8',
		timeout: STATE_TIMEOUT_MS,
		env: { ...process.env, PATH: path }
	});
	return r.stdout + r.stderr;
}

beforeAll(() => {
	repo = mkdtempSync(join(tmpdir(), 'state-sh-'));
	git('init', '-q', '-b', 'main');
	git(
		'-c',
		'user.name=t',
		'-c',
		'user.email=t@example.test',
		'commit',
		'-q',
		'--allow-empty',
		'-m',
		'init'
	);
	const notes = join(repo, 'docs/superpowers');
	mkdirSync(notes, { recursive: true });
	const plan = join(notes, 'plan.md');
	writeFileSync(
		plan,
		'# Plan\n\n#### RESUME HERE (day 2)\n\nNext: piece B, see /tmp/x/notes.md\n\n#### Older\n\nold\n'
	);
	utimesSync(plan, new Date('2026-01-01'), new Date('2026-01-01'));
	// Newer, and only mentions the phrase: the old `grep -l` picked this one.
	writeFileSync(join(notes, 'how-to.md'), 'Write a RESUME HERE block at the end of a session.\n');
	gone = mkdtempSync(join(tmpdir(), 'state-sh-wt-'));
	rmSync(gone, { recursive: true });
	git('worktree', 'add', '-q', '--detach', gone);
	rmSync(gone, { recursive: true });
});

afterAll(() => {
	rmSync(repo, { recursive: true, force: true });
});

describe('state.sh', { timeout: STATE_TIMEOUT_MS + 5_000 }, () => {
	it('shows the newest file with a RESUME HERE heading, not the newest that mentions it', () => {
		const out = runState();
		expect(out).toContain('file: docs/superpowers/plan.md');
		expect(out).toContain('newest of 1 files with the heading, 2 read)');
		expect(out).toMatch(/#### RESUME HERE \(day 2\)\n\nNext: piece B, see \/tmp\/x\/notes\.md\n/);
		expect(out).not.toContain('old\n');
	});

	it('flags a /tmp path in the block', () => {
		expect(runState()).toContain('WARNING: 1 line(s) of this block name a /tmp path');
	});

	it('prunes a worktree whose directory is gone instead of failing on it', () => {
		// The first run in this file already pruned it; register a fresh one.
		const again = mkdtempSync(join(tmpdir(), 'state-sh-wt-'));
		rmSync(again, { recursive: true });
		git('worktree', 'add', '-q', '--detach', again);
		rmSync(again, { recursive: true });
		const out = runState();
		expect(out).toContain('pruned 1 registration(s)');
		expect(out).not.toContain('fatal');
		expect(out).toMatch(/read 1 worktrees:/);
	});

	it('lists the open pull requests where only the REST API answers, as in a cloud session', () => {
		const bin = mkdtempSync(join(tmpdir(), 'state-sh-gh-'));
		// GraphQL refused: every `gh pr` fails. The real jq filter runs on the REST answer.
		writeFileSync(
			join(bin, 'gh'),
			[
				'#!/usr/bin/env bash',
				'[ "$1 $2" = "api repos/{owner}/{repo}/pulls?state=open&per_page=100" ] || exit 1',
				'[ "$3" = "--jq" ] || exit 1',
				`printf '%s' '[{"number":7,"title":"Piece A","draft":true,"head":{"ref":"a"}},{"number":8,"title":"Piece B","draft":false,"head":{"ref":"b"}}]' | jq -r "$4"`,
				''
			].join('\n')
		);
		chmodSync(join(bin, 'gh'), 0o755);
		const out = runState(`${bin}:${process.env.PATH}`);
		rmSync(bin, { recursive: true, force: true });
		expect(out).toContain('## Open pull requests\n#7 a (draft): Piece A\n#8 b: Piece B\n');
	});
});
