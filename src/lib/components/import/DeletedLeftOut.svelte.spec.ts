import { beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';

type Result = { type: string; data?: { broughtBack: number } };
type Answer = (given: { result: Result; update: () => Promise<void> }) => void;
const DONE: Result = { type: 'success', data: { broughtBack: 1 } };
const kit = vi.hoisted(() => ({
	answer: { type: 'success' } as { type: string; data?: { broughtBack: number } },
	updates: 0,
	posts: [] as [string, Record<string, FormDataEntryValue>][]
}));
vi.mock('$lib/forms/enhance', () => ({
	enhance: (form: HTMLFormElement, submit: () => Answer) => {
		form.addEventListener('submit', (event) => {
			event.preventDefault();
			kit.posts.push([form.getAttribute('action')!, Object.fromEntries(new FormData(form))]);
			submit()({ result: kit.answer, update: async () => void (kit.updates += 1) });
		});
	}
}));

import DeletedLeftOut from './DeletedLeftOut.svelte';

const bringBack = () => page.getByRole('button', { name: 'Reprendre', exact: true });

beforeEach(() => {
	kit.answer = DONE;
	kit.updates = 0;
	kit.posts = [];
});

describe('DeletedLeftOut (#1870)', () => {
	it('shows nothing when nothing was left out', async () => {
		const { container } = await render(DeletedLeftOut, { ids: [], from: 'file' });
		expect(container.textContent).toBe('');
	});

	it.each([
		[['one'], '1 transaction supprimée ignorée'],
		[['one', 'two'], '2 transactions supprimées ignorées']
	])('counts %s', async (ids, text) => {
		await render(DeletedLeftOut, { ids, from: 'file' });
		await expect.element(page.getByText(text)).toBeVisible();
	});

	it.each([
		['file', 'De retour au prochain import de ce fichier'],
		['bank', 'De retour à la prochaine synchro']
	] as const)('brings them back from a %s, and says when', async (from, done) => {
		await render(DeletedLeftOut, { ids: ['one', 'two'], from });
		await userEvent.click(bringBack());
		await expect.element(page.getByRole('status')).toHaveTextContent(done);
		await expect.element(bringBack()).not.toBeInTheDocument();
		expect(kit.posts).toEqual([['/imports?/bringBackDeleted', { ids: 'one,two', from }]]);
		// Applied to the page, the answer would take the place of the summary around this line.
		expect(kit.updates).toBe(0);
	});

	it.each([
		['is refused', { type: 'failure' }],
		['forgot none', { type: 'success', data: { broughtBack: 0 } }]
	])('says that it failed when it %s, and can be pressed again', async (_, answer) => {
		kit.answer = answer;
		await render(DeletedLeftOut, { ids: ['one'], from: 'file' });
		await userEvent.click(bringBack());
		await expect
			.element(page.getByRole('status'))
			.toHaveTextContent('Échec de l’enregistrement. À réessayer.');
		kit.answer = DONE;
		await userEvent.click(bringBack());
		await expect
			.element(page.getByRole('status'))
			.toHaveTextContent('De retour au prochain import de ce fichier');
	});
});
