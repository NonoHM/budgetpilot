import { page } from 'vitest/browser';
import { createRawSnippet } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import SettingRow from './SettingRow.svelte';

const INFO =
	'À partir de 80 % du plafond, puis au dépassement. Une alerte par budget et par mois, jamais deux.';

describe('SettingRow.svelte', () => {
	// #1785: the bubble is drawn inside the `nowrap` span that keeps the « i » beside the last word,
	// so it inherited `nowrap` and showed about 35 characters. Separates « the sentence wraps inside
	// its bubble » from « one line runs out of it »: `scrollWidth` alone sees the second.
	it('shows the whole help text inside its bubble', async () => {
		await page.viewport(390, 700);
		await render(SettingRow, {
			label: 'Budget dépassé',
			info: INFO,
			control: createRawSnippet(() => ({ render: () => '<button type="button">x</button>' }))
		});
		(page.getByRole('button', { name: INFO }).element() as HTMLElement).focus();
		const bubble = page.getByRole('tooltip');
		await expect.element(bubble).toHaveTextContent(INFO);
		const element = bubble.element();
		expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth);
	});
});
