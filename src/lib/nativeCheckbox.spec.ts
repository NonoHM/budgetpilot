import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// A checkbox written by hand takes the browser's or the forms plugin's own colour, blue, while the
// app's is ink. Outside `components/ui/` a screen uses `CheckboxField` (owner, 2026-12-27).
const BRICKS = 'src/lib/components/ui/';

/** Hand-written before this rule. Never add to it; a file that no longer holds one may stay. */
const KNOWN = new Set(['src/routes/budgets/BudgetPrefillForm.svelte']);

// The attribute alone, not the whole tag: an arrow function before `type` puts a `>` inside the tag.
const NATIVE_CHECKBOX = /\btype\s*=\s*(?:\{\s*)?["'`]?checkbox\b/;

const holdsNativeCheckbox = (source: string) => NATIVE_CHECKBOX.test(source);

describe('checkboxes come from the shared bricks', () => {
	it.each([
		['<input type="checkbox" />', true],
		['<input\n\tclass="x"\n\ttype=\'checkbox\'\n/>', true],
		["<input type={'checkbox'} />", true],
		['<input type=checkbox>', true],
		['<input onchange={(event) => pick(event)} type="checkbox" />', true],
		['<input type="radio" />', false],
		['<CheckboxField name="a" />', false]
	])('reads %j as %s', (source, expected) => {
		expect(holdsNativeCheckbox(source)).toBe(expected);
	});

	it('finds none written by hand on a screen', () => {
		const files = globSync('src/**/*.svelte').map((file) => file.replaceAll('\\', '/'));
		const holders = files.filter((file) => holdsNativeCheckbox(readFileSync(file, 'utf8')));

		// The scan sees the brick itself, so an empty answer below is not a scan that read nothing.
		expect(holders).toContain(`${BRICKS}CheckboxField.svelte`);
		expect(holders.filter((file) => !file.startsWith(BRICKS) && !KNOWN.has(file))).toEqual([]);
	});
});
