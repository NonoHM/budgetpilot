import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import Page from './+page.svelte';
import '../layout.css';

vi.mock('$app/navigation', () => ({ invalidateAll: vi.fn(async () => {}), goto: vi.fn() }));

const data = (total: number, shown = total) => ({
	waiting: {
		total,
		receipts: Array.from({ length: shown }, (_, i) => ({
			id: `w${i}`,
			fileName: `w${i}.pdf`,
			format: 'pdf' as const,
			sizeBytes: 1_234_567,
			available: true,
			addedAt: new Date('2025-12-30T12:00:00Z')
		}))
	},
	next: 100,
	receiptMaxBytes: 10_000_000
});
const show = (given: ReturnType<typeof data>) =>
	render(Page, { data: given, params: {}, form: null } as never);

const answer = (result: object) => new Response(JSON.stringify(result));
const refusal = (text: string) =>
	answer({ type: 'failure', status: 400, data: JSON.stringify([{ receiptError: 1 }, text]) });
const drop = () => {
	const dataTransfer = new DataTransfer();
	dataTransfer.items.add(new File(['x'], 'a.pdf'));
	const event = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer });
	document.querySelector('main')!.dispatchEvent(event);
};

describe('/receipts (#1759)', () => {
	beforeEach(async () => {
		await page.viewport(1280, 800);
	});

	it('says there is nothing to link when none waits', async () => {
		await show(data(0));
		await expect.element(page.getByText(m.receipts_empty_title())).toBeVisible();
		expect(document.querySelector('[data-testid=receipts-waiting]')).toBeNull();
	});

	it('lists the ones that wait, with the day each was added, and how many there are', async () => {
		await show(data(2));
		await expect
			.element(page.getByRole('heading', { name: m.receipts_waiting_heading({ count: 2 }) }))
			.toBeVisible();
		await expect.element(page.getByText('1,2 Mo · ajouté le 30 déc. 2025').first()).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: m.receipts_show_more() }))
			.not.toBeInTheDocument();
	});

	it('offers the next page while some are not shown', async () => {
		await show(data(60, 50));
		await expect
			.element(page.getByRole('link', { name: m.receipts_show_more() }))
			.toHaveAttribute('href', '?show=100');
	});

	it('takes a file dropped anywhere, by an address that holds once the page is left', async () => {
		const sent = vi.fn(async (_url: string, _init: RequestInit) =>
			answer({ type: 'success', status: 200, data: '[{}]' })
		);
		vi.stubGlobal('fetch', sent);
		await show(data(0));
		drop();
		await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
		expect(sent.mock.calls[0][0]).toBe('/receipts?/keep');
	});

	it.each([
		['before', false],
		['after', true]
	])(
		'says what was refused once the page was left, opened again %s the answer',
		async (_, late) => {
			let release = () => {};
			const held = new Promise<void>((resolve) => (release = resolve));
			vi.stubGlobal(
				'fetch',
				vi.fn(async () => (await held, refusal('Refusé.')))
			);
			const first = await show(data(0));
			drop();
			await first.unmount();
			const second = late ? null : await show(data(0));
			release();
			await new Promise((resolve) => setTimeout(resolve, 50));
			const again = second ?? (await show(data(0)));
			const alert = page.getByRole('alert');
			await expect
				.element(alert)
				.toHaveTextContent(m.receipts_refused_line({ name: 'a.pdf', reason: 'Refusé.' }));
			// Once: the visit after says nothing.
			await again.unmount();
			await show(data(0));
			await expect.element(page.getByText(m.receipts_empty_title())).toBeVisible();
			await expect.element(alert).not.toBeInTheDocument();
		}
	);
});
