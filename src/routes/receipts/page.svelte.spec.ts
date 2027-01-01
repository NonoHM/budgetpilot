import { stringify } from 'devalue';
import { page, userEvent } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import { pageOf } from '$lib/domain/paging';
import Page from './+page.svelte';
import '../layout.css';

const { invalidateAll, goto, address } = vi.hoisted(() => ({
	invalidateAll: vi.fn(async () => {}),
	goto: vi.fn(),
	address: { url: new URL('http://localhost/receipts') }
}));
vi.mock('$app/navigation', () => ({ invalidateAll, goto }));
vi.mock('$app/state', () => ({ page: address, navigating: {} }));

const data = (total: number, shown = total) => ({
	waiting: {
		paging: pageOf(total, address.url.searchParams.get('page')),
		receipts: Array.from({ length: shown }, (_, i) => ({
			id: `w${i}`,
			fileName: `w${i}.pdf`,
			format: 'pdf' as const,
			sizeBytes: 1_234_567,
			available: true,
			// A moment, shown on the reader's own clock: noon there, whatever the zone of the run.
			addedAt: new Date(2025, 11, 30, 12)
		}))
	},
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
		address.url = new URL('http://localhost/receipts');
		goto.mockClear();
	});

	it('says there is nothing to link when none waits', async () => {
		await show(data(0));
		await expect.element(page.getByText(m.receipts_empty_title())).toBeVisible();
		expect(document.querySelector('[data-testid=receipts-waiting]')).toBeNull();
	});

	it('lists the ones that wait, with the day each was added, and how many there are', async () => {
		await show(data(2));
		await expect.element(page.getByText(m.receipts_waiting_heading({ count: 2 }))).toBeVisible();
		await expect.element(page.getByText('1,2 Mo · ajouté le 30 déc. 2025').first()).toBeVisible();
		expect(page.getByRole('search').elements()).toEqual([]);
		expect(page.getByRole('navigation').elements()).toEqual([]);
	});

	// What the eye sees: the icons and the button's border, not the 44 px areas around the icons.
	it.each([1280, 390])(
		'puts the same space between the three actions of a row, at %i',
		async (w) => {
			await page.viewport(w, 800);
			await show(data(1));
			await expect.element(page.getByRole('button', { name: m.receipts_match_aria({ name: 'w0.pdf' }) })).toBeVisible(); // prettier-ignore
			const row = document.querySelector('[data-testid=receipts-waiting] li')!;
			const box = (element: Element) => element.getBoundingClientRect();
			const [open, link, bin] = row.querySelectorAll('a, button');
			const icon = box([...open.querySelectorAll('svg')].at(-1)!);
			const before = box(link).left - icon.right;
			const after = box(bin.querySelector('svg')!).left - box(link).right;
			expect(before).toBeCloseTo(after, 0);
			expect(before).toBeGreaterThanOrEqual(12);
			// The areas to press do not cross.
			expect(box(open).right).toBeLessThanOrEqual(box(link).left);
			expect(box(link).right).toBeLessThanOrEqual(box(bin).left);
		}
	);

	it('turns the page past fifty, and keeps a search that found nothing on screen', async () => {
		address.url = new URL('http://localhost/receipts?q=ab&page=2');
		const { rerender } = await show(data(120, 50));
		await expect
			.element(page.getByRole('link', { name: m.transactions_next() }).first())
			.toHaveAttribute('href', '/receipts?q=ab&page=3');
		await rerender({ data: data(0) } as never);
		await expect.element(page.getByRole('search')).toBeVisible();
		await expect.element(page.getByText(m.common_combobox_no_results())).toBeVisible();
		await expect.element(page.getByText(m.receipts_empty_title())).not.toBeInTheDocument();
	});

	it.each([
		['?q=ab&page=2', 1],
		['', 0]
	])('goes back to the newest once a file is added, from « %s »', async (search, times) => {
		address.url = new URL(`http://localhost/receipts${search}`);
		const sent = vi.fn(async () => answer({ type: 'success', status: 200, data: '[{}]' }));
		vi.stubGlobal('fetch', sent);
		await show(data(60, 50));
		drop();
		await expect.element(page.getByRole('status').first()).toHaveTextContent(m.receipts_added_one()); // prettier-ignore
		expect(goto).toHaveBeenCalledTimes(times);
		if (times) expect(goto.mock.calls[0][0]).toBe('/receipts');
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

	describe('choosing the transaction of one that waits', () => {
		const transaction = (id: string, over: object = {}) => ({
			id,
			date: '2025-12-29',
			label: id,
			amountCents: -5500,
			currency: 'EUR',
			exponent: 2,
			hasReceipt: false,
			...over
		});
		type Fields = Record<string, unknown>;
		let sent: [string, Fields][];
		/** What the server answers, by the action and what was posted. */
		function serve(answers: Record<string, (fields: Fields) => object | Promise<object>>) {
			sent = [];
			vi.stubGlobal(
				'fetch',
				vi.fn(async (url: string, init: RequestInit) => {
					const fields = Object.fromEntries(init.body as FormData);
					sent.push([url, fields]);
					const said = await answers[url](fields);
					return said instanceof Response
						? said
						: answer({ type: 'success', status: 200, data: stringify(said) });
				})
			);
		}
		const PROPOSE = '/receipts?/propose';
		const LINK = '/transactions?/linkReceipts';
		const UNLINK = '/transactions?/unlinkReceipt';
		const proposed = (...transactions: object[]) => ({ proposed: transactions });
		const open = (name = 'w0.pdf') =>
			page.getByRole('button', { name: m.receipts_match_aria({ name }) }).click();
		const dialog = page.getByRole('dialog');
		const matches = () =>
			[...document.querySelectorAll('[data-testid=receipt-matches] button')].map((row) =>
				row.textContent!.replace(/\s+/g, ' ').trim()
			);
		const undo = page.getByRole('button', { name: m.transactions_accepted_undo() });

		beforeEach(() => vi.clearAllMocks());

		it('proposes both transactions of the same amount, and links neither', async () => {
			serve({
				[PROPOSE]: () =>
					proposed(transaction('Librairie'), transaction('Garage', { hasReceipt: true }))
			});
			await show(data(1));
			await open();
			await vi.waitFor(() =>
				expect(matches()).toEqual([
					'Librairie 29 déc. 2025 -55,00 €',
					`Garage 29 déc. 2025 ${m.receipts_attached_aria()} -55,00 €`
				])
			);
			expect(sent).toEqual([[PROPOSE, { receiptId: 'w0', text: '' }]]);
			await expect
				.element(dialog.getByText(m.receipts_match_around({ date: '30 déc. 2025' })))
				.toBeVisible();
		});

		it('links the one pressed, says so where the undo is, and undoes it', async () => {
			serve({
				[PROPOSE]: () => proposed(transaction('t1', { label: 'Librairie' })),
				[LINK]: () => ({}),
				[UNLINK]: () => ({})
			});
			const { rerender } = await show(data(2));
			await open();
			await dialog.getByRole('button', { name: /Librairie/ }).click();
			await expect.element(dialog).not.toBeInTheDocument();
			await expect
				.element(page.getByText(m.receipts_match_done({ transaction: 'Librairie · -55,00 €' })))
				.toBeVisible();
			expect(document.activeElement).toBe(document.querySelector('#receipts-waiting'));
			await rerender({ data: data(0) } as never);
			await undo.click();
			await expect.element(undo).not.toBeInTheDocument();
			const names = { receiptId: 'w0', transactionId: 't1' };
			expect(sent.slice(1)).toEqual([
				[LINK, names],
				[UNLINK, names]
			]);
			expect(invalidateAll).toHaveBeenCalledTimes(2);
		});

		it('searches once something is typed, and shows the answer to the last one alone', async () => {
			const held: Record<string, (value: object) => void> = {};
			serve({
				[PROPOSE]: ({ text }) =>
					text === ''
						? proposed(transaction('of that day'))
						: new Promise<object>((done) => (held[String(text)] = done))
			});
			await show(data(1));
			await open();
			await vi.waitFor(() => expect(matches()).toHaveLength(1));
			const field = dialog.getByRole('searchbox', { name: m.receipts_match_search() });
			await userEvent.fill(field, '5');
			await vi.waitFor(() => expect(Object.keys(held)).toEqual(['5']));
			await userEvent.fill(field, '55');
			await vi.waitFor(() => expect(Object.keys(held)).toEqual(['5', '55']));
			held['55'](proposed());
			await expect.element(dialog.getByText(m.receipts_match_none_found())).toBeVisible();
			held['5'](proposed(transaction('late')));
			await new Promise((done) => setTimeout(done, 50));
			expect(matches()).toEqual([]);
		});

		it('says what to do when nothing is near, and goes back to it once the field is cleared', async () => {
			serve({ [PROPOSE]: () => proposed() });
			await show(data(1));
			await open();
			await expect
				.element(dialog.getByText(m.receipts_match_none_around({ date: '30 déc. 2025' })))
				.toBeVisible();
			const field = dialog.getByRole('searchbox');
			await userEvent.fill(field, 'abc');
			await expect.element(dialog.getByText(m.receipts_match_none_found())).toBeVisible();
			await dialog.getByRole('button', { name: m.common_search_clear_aria() }).click();
			await expect
				.element(dialog.getByText(m.receipts_match_none_around({ date: '30 déc. 2025' })))
				.toBeVisible();
		});

		it('searches again after an answer that was lost', async () => {
			let lost = true;
			serve({
				[PROPOSE]: () => {
					if (!lost) return proposed(transaction('Librairie'));
					lost = false;
					throw new TypeError('network');
				}
			});
			await show(data(1));
			await open();
			await expect.element(dialog.getByRole('alert')).toMatchTextContent(m.receipts_match_failed());
			await dialog.getByRole('button', { name: m.common_retry() }).click();
			await vi.waitFor(() => expect(matches()).toHaveLength(1));
			await expect.element(dialog.getByRole('alert')).not.toBeInTheDocument();
		});

		it('keeps the window open on a refusal, unless the receipt no longer waits', async () => {
			serve({
				[PROPOSE]: () => proposed(transaction('Librairie')),
				[LINK]: () => refusal('Refusé.')
			});
			const { rerender } = await show(data(1));
			await open();
			const row = dialog.getByRole('button', { name: /Librairie/ });
			await row.click();
			await expect.element(dialog.getByRole('alert')).toHaveTextContent('Refusé.');
			invalidateAll.mockImplementationOnce(() => rerender({ data: data(0) } as never));
			await row.click();
			await expect.element(dialog).not.toBeInTheDocument();
			await expect.element(page.getByRole('alert')).toHaveTextContent('Refusé.');
			await expect.element(undo).not.toBeInTheDocument();
		});

		it('links nothing else while an undo is on its way, so its answer cannot speak of another', async () => {
			let release = () => {};
			serve({
				[PROPOSE]: () => proposed(transaction('Librairie')),
				[LINK]: () => ({}),
				[UNLINK]: () => new Promise((done) => (release = () => done({})))
			});
			await show(data(2));
			await open();
			await dialog.getByRole('button', { name: /Librairie/ }).click();
			await undo.click();
			const next = page.getByRole('button', { name: m.receipts_match_aria({ name: 'w1.pdf' }) });
			await expect.element(next).toBeDisabled();
			await vi.waitFor(() => expect(sent).toHaveLength(3));
			release();
			await expect.element(next).toBeEnabled();
		});

		it('takes the last list away once the next one is slow to come', async () => {
			serve({
				[PROPOSE]: ({ text }) =>
					text === '55' ? new Promise(() => {}) : proposed(transaction('of 5'))
			});
			await show(data(1));
			await open();
			const field = dialog.getByRole('searchbox');
			await userEvent.fill(field, '5');
			await expect.element(dialog.getByText(m.receipts_match_found())).toBeVisible();
			await userEvent.fill(field, '55');
			await vi.waitFor(() => expect(matches()).toEqual([]));
			await expect.element(dialog.getByText(m.receipts_match_found())).not.toBeInTheDocument();
		});

		it('keeps the undo when its answer is lost, without reloading a page the network cannot give', async () => {
			serve({
				[PROPOSE]: () => proposed(transaction('Librairie')),
				[LINK]: () => ({}),
				[UNLINK]: () => {
					throw new TypeError('network');
				}
			});
			await show(data(1));
			await open();
			await dialog.getByRole('button', { name: /Librairie/ }).click();
			await undo.click();
			await expect.element(page.getByText(m.receipts_unlink_failed())).toBeVisible();
			await expect.element(undo).toBeVisible();
			expect(invalidateAll).toHaveBeenCalledTimes(1);
		});
	});
});
