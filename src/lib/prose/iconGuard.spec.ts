import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

/**
 * ONE SET OF ICONS, LINTED (#1693). Each case plants the thing the rule refuses, at a path that
 * exists because typed Svelte linting reads no other, and the calibration is the same markup where
 * it is allowed.
 */
const eslint = new ESLint({ cwd: process.cwd() });
const SCREEN = 'src/routes/rules/+page.svelte';
const HOLDER = 'src/lib/components/ui/Icon.svelte';

async function iconMessages(code: string, filePath: string): Promise<string[]> {
	const [result] = await eslint.lintText(code, { filePath });
	const fatal = result.messages.find((message) => message.fatal);
	if (fatal) throw new Error(`${filePath} was not linted: ${fatal.message}`);
	return result.messages.map((message) => message.message).filter((text) => text.includes('#1693'));
}

const SVG = '<svg viewBox="0 0 20 20"><path d="m8 5 5 5-5 5" /></svg>\n';
const LUCIDE =
	'<script lang="ts">\n\timport X from \'@lucide/svelte/icons/x\';\n</script>\n\n<X />\n';

describe('icons come from Icon alone (#1693)', () => {
	it.each([
		['an svg drawn on a screen', SVG],
		['a Lucide glyph imported beside Icon', LUCIDE],
		['a typed cross', '<button aria-label="Close">✕</button>\n'],
		['a typed cross on its own line', '<span>\n\t×\n</span>\n'],
		['a typed plus', '<span aria-hidden="true">+</span>\n']
	])('refuses %s', async (_what, code) => {
		expect(await iconMessages(code, SCREEN)).toHaveLength(1);
	});

	it('lets a sentence hold the same signs', async () => {
		expect(await iconMessages('<p>2 × 3 + 1</p>\n', SCREEN)).toEqual([]);
	});

	it('lets Icon import Lucide, and a chart draw', async () => {
		expect(await iconMessages(LUCIDE, HOLDER)).toEqual([]);
		expect(await iconMessages(SVG, 'src/lib/components/ui/NetWorthChart.svelte')).toEqual([]);
	});

	// The block that opens Icon to Lucide replaces the whole rule, so the other doors are re-stated.
	it('keeps the other import doors shut in Icon', async () => {
		const [result] = await eslint.lintText(
			'<script lang="ts">\n\timport { Ollama } from \'ollama/browser\';\n\tvoid Ollama;\n</script>\n',
			{ filePath: HOLDER }
		);
		expect(result.messages.map((message) => message.ruleId)).toContain('no-restricted-imports');
	});
	// Typed linting starts a TypeScript project: seconds, on a cold machine.
}, 60_000);
