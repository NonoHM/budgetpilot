import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tableHead } from './styles';

// #332: the referential had no table brick while every screen styled its own header, five ways
// (grey band or not, uppercase or not, 11 px zinc-400 or 12 px zinc-500). The owner saw three of
// them side by side on 2026-12-04. Every route table now heads with the one `tableHead` token from
// `src/lib/styles.ts`, and nothing inside the head restyles it.
const files = execFileSync(
	'git',
	['ls-files', 'src/routes/*.svelte', 'src/lib/components/ui/DataTable.svelte'],
	{ encoding: 'utf8' }
)
	.split('\n')
	.filter(Boolean);

function heads(): { file: string; head: string }[] {
	return files.flatMap((file) => {
		const src = readFileSync(file, 'utf8');
		return [...src.matchAll(/<thead[\s\S]*?<\/thead>/g)].map((m) => ({ file, head: m[0] }));
	});
}

describe('every route table uses the shared header (#332)', () => {
	it('reads the screens and the shared table, and finds their heads', () => {
		expect(files.length).toBeGreaterThan(20);
		// A screen on the shared table has no head of its own left to find (#1879).
		const shared = files.flatMap((file) => readFileSync(file, 'utf8').match(/<DataTable\b/g) ?? []);
		expect(heads().length).toBeGreaterThanOrEqual(4);
		expect(heads().length + shared.length).toBeGreaterThanOrEqual(12);
	});

	it('opens each <thead> with class={tableHead}', () => {
		const off = heads()
			.filter(({ head }) => !/^<thead\s+class=\{tableHead\}>/.test(head))
			.map(({ file, head }) => `${file}: ${head.slice(0, 80)}`);
		expect(off).toEqual([]);
	});

	// Owner 2026-12-05: the band read heavy. B of three rendered variants: no fill, the rule under
	// the head, grey medium headings (shadcn/ui, Stripe; design-taste found no band in 11 of 11 study
	// tables). zinc-600 keeps 7:1 on white. Separates the banded head (#1558) from this one.
	it('heads every table with a rule and grey headings, no band, no caps', () => {
		const classes = tableHead.split(' ');
		// Owner 2026-12-05: the head must stand apart from the body without a band. Its rule is
		// darker than the rows' zinc-100/200 dividers and its headings heavier than their text.
		expect(classes).toEqual(
			expect.arrayContaining(['border-b', 'border-zinc-300', 'text-zinc-600', 'font-semibold'])
		);
		expect(classes.filter((c) => c.startsWith('bg-'))).toEqual([]);
		expect(tableHead).not.toMatch(/\buppercase\b/);
	});

	it('restyles nothing inside the head: no uppercase, no own size, colour or weight', () => {
		const off = heads()
			.filter(({ head }) =>
				/\buppercase\b|text-\[11px\]|text-zinc-400|bg-zinc-50|tracking-wide|\bfont-(?:normal|medium|semibold|bold)\b/.test(
					head
				)
			)
			.map(({ file }) => file);
		expect(off).toEqual([]);
	});
});
