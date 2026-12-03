import { describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import '../layout.css';
import * as m from '$lib/paraglide/messages';
import type { DesignationFile } from '$lib/domain/columnDesignation';

vi.mock('$app/navigation', async () => ({
	...(await import('$lib/testing/navigationStub')),
	goto: vi.fn(async () => {})
}));

import ImportPage from './+page.svelte';
import type { PageData } from './$types';

/**
 * #1273: a refusal sits beside what caused it (NN/g: « close to the error's source »).
 *
 * - A refusal of the FILE alone sits above the file picker, where the member reads it before choosing
 *   again, as GOV.UK places an error message before its field. Before #1273 it sat between the picker
 *   and « Import statement », read only after the new choice.
 * - A refusal that ASKS something (the designation offer here; the reading and account questions take
 *   the same branch) stays directly above its question, below the picker. Moving it above the picker
 *   put the picker between the sentence and the control that answers it (contradiction pass).
 *
 * The page renders its upload form twice (390 and 1280), so the first property is asserted on every
 * form carrying the refusal, with the count of such forms beside it: an empty loop would pass.
 */
const DATA = { user: null, correction: null } as unknown as PageData;
const REFUSAL = 'This file has no transaction rows.';
const following = (a: Node, b: Node) =>
	Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const refusalsIn = (root: ParentNode) =>
	[...root.querySelectorAll('[role="alert"]')].filter((el) => el.textContent?.includes(REFUSAL));
/** The one refusal in `root`; two would be two mounts both drawn, which the count separates. */
const refusalIn = (root: ParentNode) => {
	const found = refusalsIn(root);
	expect(found, 'exactly one refusal').toHaveLength(1);
	return found[0];
};

describe('a refused file', () => {
	it('is named above the file picker, in both upload forms', async () => {
		const { container } = await render(ImportPage, {
			data: DATA,
			form: { error: REFUSAL } as never
		});

		const forms = [...container.querySelectorAll('form')].filter((form) =>
			form.querySelector('input[type="file"]')
		);
		expect(forms).toHaveLength(2);
		for (const form of forms) {
			const alert = refusalIn(form);
			expect(alert, 'the refusal renders inside the form').toBeTruthy();
			expect(following(alert!, form.querySelector('input[type="file"]')!), 'picker follows').toBe(
				true
			);
		}
	});
});

const VIEW = {
	name: 'releve.csv',
	headers: ['Jour', 'Intitule', 'Somme'],
	samples: [['24/06/2026'], ['MERCERIE'], ['-24,90']],
	previewRows: [['24/06/2026', 'MERCERIE', '-24,90']],
	coverage: [1, 1, 1],
	firstRow: ['24/06/2026', 'MERCERIE', '-24,90'],
	proposals: {
		designated: { date: 0, label: null, amount: 2, category: null, currency: null },
		candidates: { date: [0], label: [], amount: [2], category: [], currency: [] }
	},
	rowCount: 1,
	detectedHeaderRow: true
} as DesignationFile;

describe('a refusal that asks something', () => {
	it('stays above its question, with the picker before it rather than between them', async () => {
		await page.viewport(1280, 800);
		const { container } = await render(ImportPage, {
			data: DATA,
			form: { error: REFUSAL, designation: VIEW } as never
		});
		// Desktop mount; the offer exists only for the file it was given for.
		const section = container.querySelectorAll('main > section')[0] as HTMLElement;
		const input = section.querySelector('input[type=file]') as HTMLInputElement;
		await userEvent.upload(input, new File(['a,b,c\n1,2,3\n'], 'releve.csv', { type: 'text/csv' }));
		await userEvent.click(section.querySelector('button[type=submit]') as HTMLElement);

		const offerIn = () =>
			[...section.querySelectorAll('button')].find(
				(button) => button.textContent?.trim() === m.import_columns_offer()
			);
		const offer = await vi.waitFor(() => {
			const button = offerIn();
			if (!button) throw new Error('offer not drawn');
			return button;
		});
		const alert = refusalIn(section);
		expect(alert, 'the refusal renders').toBeTruthy();
		expect(following(input, alert!), 'the picker comes first').toBe(true);
		expect(following(alert!, offer), 'the question follows the refusal').toBe(true);

		// Choosing another file retires the question but must not move the sentence: the placement
		// follows the server's reply, not the picker, so the drop zone never jumps under the pointer.
		await userEvent.upload(input, new File(['x\n'], 'other.csv', { type: 'text/csv' }));
		await expect.poll(() => offerIn()).toBeUndefined();
		expect(following(input, refusalIn(section)), 'still after the picker').toBe(true);
	});
});
