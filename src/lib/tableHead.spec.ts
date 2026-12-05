import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tableHead } from './styles';

// #332: the referential had no table brick while every screen styled its own header, five ways
// (grey band or not, uppercase or not, 11 px zinc-400 or 12 px zinc-500). The owner saw three of
// them side by side on 2026-12-04. Every route table now heads with the one `tableHead` token from
// `src/lib/styles.ts`, and nothing inside the head restyles it.
const files = execFileSync('git', ['ls-files', 'src/routes/*.svelte'], { encoding: 'utf8' })
	.split('\n')
	.filter(Boolean);

function heads(): { file: string; head: string }[] {
	return files.flatMap((file) => {
		const src = readFileSync(file, 'utf8');
		return [...src.matchAll(/<thead[\s\S]*?<\/thead>/g)].map((m) => ({ file, head: m[0] }));
	});
}

describe('every route table uses the shared header (#332)', () => {
	it('reads the route files and finds their tables', () => {
		expect(files.length).toBeGreaterThan(20);
		expect(heads().length).toBeGreaterThanOrEqual(12);
	});

	it('opens each <thead> with class={tableHead}', () => {
		const off = heads()
			.filter(({ head }) => !/^<thead\s+class=\{tableHead\}>/.test(head))
			.map(({ file, head }) => `${file}: ${head.slice(0, 80)}`);
		expect(off).toEqual([]);
	});

	// Owner 2026-12-05: the grey band separated the head from the rows; uppercase stays out
	// (all caps reads slower). Separates a banded head from a bare one, and catches caps returning.
	it('heads every table with a grey band in sentence case', () => {
		expect(tableHead.split(' ')).toContain('bg-zinc-100');
		expect(tableHead).not.toMatch(/\buppercase\b/);
		// zinc-500 on the zinc-100 band is 4.4:1, under WCAG 1.4.3's 4.5 for 12 px text; zinc-600 is 7:1.
		expect(tableHead.split(' ')).toContain('text-zinc-600');
	});

	it('restyles nothing inside the head: no uppercase, no own size or colour', () => {
		const off = heads()
			.filter(({ head }) =>
				/\buppercase\b|text-\[11px\]|text-zinc-400|bg-zinc-50|tracking-wide/.test(head)
			)
			.map(({ file }) => file);
		expect(off).toEqual([]);
	});
});
