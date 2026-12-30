import { page } from 'vitest/browser';
import { createRawSnippet } from 'svelte';
import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { arrangeable } from '$lib/domain/blockLayout';
import * as m from '$lib/paraglide/messages';

type Answer = (given: { result: { type: string }; update: () => Promise<void> }) => Promise<void>;
const kit = vi.hoisted(() => ({ answer: undefined as undefined | Answer }));
vi.mock('$lib/forms/enhance', () => ({
	enhance: (form: HTMLFormElement, submit: () => Answer) => {
		form.addEventListener('submit', (event) => {
			event.preventDefault();
			kit.answer = submit();
		});
	}
}));

import BlockEditor from './BlockEditor.svelte';

it('follows a session that ended to the sign-in page', async () => {
	const model = arrangeable({ recent: { main: true, min: 2, h: 6 } });
	await render(BlockEditor<'recent'>, {
		page: model,
		layout: model.stored(null),
		blocks: { recent: { label: 'Recent', icon: 'transactions', group: 'Activity' } },
		rows: {},
		stacked: true,
		lead: createRawSnippet(() => ({ render: () => '<p>Lead</p>' })),
		block: createRawSnippet(() => ({ render: () => '<div>Card</div>' })),
		onsaved: vi.fn(),
		oncancel: vi.fn()
	});
	await page.getByRole('button', { name: m.common_save() }).click();
	const update = vi.fn(async () => {});
	await kit.answer!({ result: { type: 'redirect' }, update });
	expect(update).toHaveBeenCalledOnce();
	await expect.element(page.getByText(m.layout_save_failed())).not.toBeInTheDocument();
});
