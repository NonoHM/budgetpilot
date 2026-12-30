import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

/**
 * EVERY AMOUNT ON A SCREEN CAN BE HIDDEN (#1826), LINTED. Each case plants what the rule refuses, at
 * a path that exists because typed Svelte linting reads no other.
 */
const eslint = new ESLint({ cwd: process.cwd() });
const SCREEN = 'src/routes/reports/+page.svelte';

async function messages(code: string, filePath = SCREEN): Promise<string[]> {
	const [result] = await eslint.lintText(code, { filePath });
	const fatal = result.messages.find((message) => message.fatal);
	if (fatal) throw new Error(`${filePath} was not linted: ${fatal.message}`);
	return result.messages.map((message) => message.message).filter((text) => text.includes('#1826'));
}

const script = (body: string) => `<script lang="ts">\n\t${body}\n</script>\n`;
const imports = (names: string, from: string) =>
	script(`import { ${names} } from '${from}';\n\tvoid [${names}];`);

describe('a screen formats an amount through the door that hides it', () => {
	it.each([
		['formatCents', '$lib/domain/budget'],
		['formatBudgetDelta', '$lib/domain/budget'],
		['formatMoney', '$lib/domain/money'],
		['formatMoneyWithoutSymbol', '$lib/domain/money'],
		['formatGoalDelta', '$lib/domain/savingsGoal'],
		['formatAmountRangeBounds', '$lib/domain/upcomingBills'],
		['formatCents', '../../lib/domain/budget']
	])('refuses %s from %s', async (name, from) => {
		expect(await messages(imports(name, from))).toHaveLength(1);
	});

	it('refuses a currency formatted by hand', async () => {
		const code = script(
			"const f = new Intl.NumberFormat('fr', { style: 'currency', currency: 'EUR' });\n\tvoid f;"
		);
		expect(await messages(code)).toHaveLength(1);
	});

	it('lets a screen use the door, and the rest of the domain', async () => {
		expect(await messages(imports('formatCents', '$lib/money/display'))).toEqual([]);
		expect(await messages(imports('money, toInputValue', '$lib/domain/money'))).toEqual([]);
	});

	it('lets the PDF preview write its made-up amounts', async () => {
		expect(
			await messages(
				imports('formatCents', '$lib/domain/budget'),
				'src/lib/components/pdf/PdfPreview.svelte'
			)
		).toEqual([]);
	});

	// The block that adds this door replaces the whole rule, so the others are re-stated in it.
	it('keeps the other doors shut on a screen', async () => {
		const [result] = await eslint.lintText(imports('enhance', '$app/forms'), { filePath: SCREEN });
		expect(result.messages.map((message) => message.ruleId)).toContain('no-restricted-imports');
	});
}, 60_000);
