import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

type Answer = (given: { result: { type: string }; update: () => Promise<void> }) => Promise<void>;
const kit = vi.hoisted(() => ({
	submit: undefined as undefined | (() => Answer),
	refresh: async (): Promise<void> => {}
}));
vi.mock('$app/navigation', () => ({ invalidateAll: () => kit.refresh() }));
vi.mock('$lib/forms/enhance', () => ({
	enhance: (element: HTMLFormElement, submit: typeof kit.submit) => {
		kit.submit = submit;
		element.addEventListener('submit', (event) => event.preventDefault());
	}
}));

import AlertDetails from './AlertDetails.svelte';

describe('AlertDetails', () => {
	it('posts the choice as shown, one answer at a time', async () => {
		const posted: Array<Record<string, unknown>> = [];
		const view = await render(AlertDetails, { details: false });
		view.container.querySelector('form')!.addEventListener('submit', (event) => {
			posted.push(Object.fromEntries(new FormData(event.currentTarget as HTMLFormElement)));
		});
		const details = page.getByRole('switch', { name: 'Détail des alertes' });
		await userEvent.click(details);
		await vi.waitFor(() => expect(posted).toEqual([{ details: 'on' }]));
		await expect.element(details).toHaveAttribute('aria-checked', 'true');
		// Not answered yet.
		await userEvent.click(details);
		expect(posted).toHaveLength(1);

		kit.refresh = () => view.rerender({ details: true }) as Promise<void>;
		await kit.submit!()({ result: { type: 'success' }, update: async () => {} });
		await userEvent.click(details);
		await vi.waitFor(() => expect(posted).toEqual([{ details: 'on' }, {}]));
	});
});
