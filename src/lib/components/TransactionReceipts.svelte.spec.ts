import { page, userEvent } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import type { WaitingReceipts } from '$lib/server/receipts/service';
import TransactionReceipts from './TransactionReceipts.svelte';
import '../../routes/layout.css';

const { invalidateAll } = vi.hoisted(() => ({ invalidateAll: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => ({ invalidateAll, goto: vi.fn() }));

const answer = (result: object) => new Response(JSON.stringify(result));
const ok = () => answer({ type: 'success', status: 200, data: '[{}]' });
const refusal = (text: string) =>
	answer({ type: 'failure', status: 400, data: JSON.stringify([{ receiptError: 1 }, text]) });

const receipt = (id: string, over: object = {}) => ({
	id,
	fileName: `${id}.png`,
	format: 'png' as const,
	sizeBytes: 1_234_567,
	available: true,
	...over
});
const props = (receipts: ReturnType<typeof receipt>[] = []) => ({
	transactionId: 'tx-1',
	transactionText: 'Librairie · -23,80 €',
	receipts,
	waiting: { total: 0, receipts: [] } as WaitingReceipts,
	maxBytes: 1000,
	attachAction: '?/attachReceipt',
	linkAction: '?/linkReceipts',
	unlinkAction: '?/unlinkReceipt',
	deleteAction: '?/deleteReceipt',
	onLateRefusal: vi.fn<(line: string) => void>()
});
const line = (name: string, reason: string) => m.receipts_refused_line({ name, reason });
const file = (name: string, bytes = 3) => new File([new Uint8Array(bytes)], name);

const choose = (files: File[]) => {
	const input = document.querySelector<HTMLInputElement>('input[type=file][multiple]')!;
	const data = new DataTransfer();
	for (const one of files) data.items.add(one);
	input.files = data.files;
	input.dispatchEvent(new Event('change', { bubbles: true }));
};
let sent: { url: string; fields: Record<string, unknown> }[];

/** Each answer is taken in turn; the last one repeats. */
function serve(...answers: (() => Response)[]) {
	sent = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init: RequestInit) => {
			// prettier-ignore
			sent.push({ url, fields: Object.fromEntries(init.body as FormData) });
			return (answers.length > 1 ? answers.shift()! : answers[0])();
		})
	);
}

describe('TransactionReceipts.svelte', () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await page.viewport(1280, 800);
		serve(ok);
	});

	it('sends each file on its own, in the order chosen, and refreshes the list', async () => {
		await render(TransactionReceipts, props());
		choose([file('a.png'), file('b.pdf')]);
		await vi.waitFor(() => expect(invalidateAll).toHaveBeenCalledTimes(2));
		expect(
			sent.map(({ url, fields }) => [url, fields.transactionId, (fields.receipt as File).name])
		).toEqual([
			// prettier-ignore
			['?/attachReceipt', 'tx-1', 'a.png'],
			['?/attachReceipt', 'tx-1', 'b.pdf']
		]);
	});

	it('names a row with the text it shows, so it can be called by voice', async () => {
		await render(
			TransactionReceipts,
			props([receipt('photo'), receipt('bill', { format: 'pdf' })])
		);
		const words = (text: string) => text.replace(/\s+/g, ' ').trim();
		const rows = [...document.querySelectorAll('li > button:first-child, li > a')];
		expect(rows).toHaveLength(2);
		for (const row of rows) {
			const shown = [...row.querySelectorAll('span.block')].map((e) => words(e.textContent!));
			expect(words(row.getAttribute('aria-label')!)).toContain(shown.join(' '));
		}
	});

	it('keeps every file with the transaction it was chosen on', async () => {
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		const screen = await render(TransactionReceipts, props());
		const answering = globalThis.fetch;
		vi.stubGlobal(
			'fetch',
			vi.fn(async (...request: Parameters<typeof fetch>) => {
				const response = await answering(...request);
				await held;
				return response;
			})
		);
		choose([file('a.png'), file('b.png')]);
		await vi.waitFor(() => expect(sent.length).toBe(1));
		await screen.rerender({ ...props(), transactionId: 'tx-2' });
		release();
		await vi.waitFor(() => expect(sent.length).toBe(2));
		expect(sent.map(({ fields }) => fields.transactionId)).toEqual(['tx-1', 'tx-1']);
	});

	it('refuses a file over the limit without sending it, and still sends the next', async () => {
		await render(TransactionReceipts, props());
		choose([file('large.png', 1001), file('b.png')]);
		await expect
			.element(page.getByRole('alert'))
			.toHaveTextContent(line('large.png', m.receipts_error_too_large({ max: 0.001 })));
		await vi.waitFor(() => expect(invalidateAll).toHaveBeenCalledTimes(1));
		expect(sent.length).toBe(1);
		expect((sent[0].fields.receipt as File).name).toBe('b.png');
	});

	it('sends a heavy photo lighter, over the limit or not, and as taken once the setting says so', async () => {
		const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 1200 });
		const ink = canvas.getContext('2d')!;
		const grain = ink.createImageData(1200, 1200);
		let seed = 7;
		for (let at = 0; at < grain.data.length; at += 4) {
			seed = (seed * 16807) % 2147483647;
			grain.data.fill(200 + (seed % 40), at, at + 3);
			grain.data[at + 3] = 255;
		}
		ink.putImageData(grain, 0, 0);
		const png = await new Promise<Blob>((done) =>
			canvas.toBlob((blob) => done(blob!), 'image/png')
		);
		const photo = new File([png], 'ticket.png', { type: 'image/png' });
		const screen = await render(TransactionReceipts, { ...props(), maxBytes: photo.size - 1 });

		choose([photo]);
		await vi.waitFor(() => expect(sent.length).toBe(1), 5000);
		const [{ fields }] = sent;
		expect((fields.receipt as File).name).toBe('ticket.png');
		expect((fields.receipt as File).size).toBeLessThan(photo.size * 0.8);

		document.cookie = 'bp-receipt-photos=as-taken; path=/';
		try {
			await screen.rerender({ ...props(), maxBytes: photo.size });
			choose([photo]);
			await vi.waitFor(() => expect(sent.length).toBe(2), 5000);
			expect((sent[1].fields.receipt as File).size).toBe(photo.size);
			await vi.waitFor(() => expect(invalidateAll).toHaveBeenCalledTimes(2));
		} finally {
			document.cookie = 'bp-receipt-photos=; path=/; max-age=0';
		}
	});

	it('shows what the server answered, and a sentence of its own when nothing answered', async () => {
		serve(() => refusal('Refusé.'));
		await render(TransactionReceipts, props());
		choose([file('a.png')]);
		await expect.element(page.getByRole('alert')).toHaveTextContent(line('a.png', 'Refusé.'));
		expect(invalidateAll).not.toHaveBeenCalled();

		vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline')))); // prettier-ignore
		choose([file('a.png')]);
		await expect
			.element(page.getByRole('alert'))
			.toHaveTextContent(line('a.png', m.receipts_error_failed()));
	});

	it('shows a photo in a window, and only downloads a PDF', async () => {
		await render(TransactionReceipts, props([receipt('photo'), receipt('bill', { fileName: 'bill.pdf', format: 'pdf' })])); // prettier-ignore
		const pdf = page.getByRole('link', { name: m.receipts_download_aria({ name: 'bill.pdf' }) });
		await expect.element(pdf).toHaveAttribute('href', '/receipts/bill');
		await page.getByRole('button', { name: m.receipts_open_aria({ name: 'photo.png' }) }).click();
		await expect.element(page.getByRole('img', { name: 'photo.png' })).toHaveAttribute('src', '/receipts/photo'); // prettier-ignore
	});

	it('closes its window on Escape without the screen behind hearing it', async () => {
		const behind = vi.fn();
		window.addEventListener('keydown', behind);
		await render(TransactionReceipts, props([receipt('photo')]));
		await page.getByRole('button', { name: m.receipts_open_aria({ name: 'photo.png' }) }).click();
		behind.mockClear();
		await userEvent.keyboard('{Escape}');
		await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
		expect(behind).not.toHaveBeenCalled();
		window.removeEventListener('keydown', behind);
	});

	it('deletes after a confirmation, and keeps the window open on a refusal', async () => {
		serve(() => refusal('Refusé.'), ok);
		await render(TransactionReceipts, props([receipt('photo')]));
		await page.getByRole('button', { name: m.receipts_delete_aria({ name: 'photo.png' }) }).click();
		expect(sent).toEqual([]);
		const dialog = page.getByRole('dialog');
		await expect.element(dialog.getByText('photo.png')).toBeVisible();
		expect(dialog.element().querySelector('img')!.getAttribute('src')).toBe('/receipts/photo');
		expect(dialog.element().textContent).toContain(m.imports_delete_confirm_irreversible());
		await dialog.getByRole('button', { name: m.common_delete() }).click();
		await expect.element(dialog.getByText('Refusé.')).toBeVisible();
		await dialog.getByRole('button', { name: m.common_retry() }).click();
		await expect.element(dialog).not.toBeInTheDocument();
		expect(sent).toEqual([
			{ url: '?/deleteReceipt', fields: { receiptId: 'photo' } },
			{ url: '?/deleteReceipt', fields: { receiptId: 'photo' } }
		]);
	});

	it('says a deletion had no answer without reloading a page the network cannot give', async () => {
		serve(() => {
			throw new TypeError('network');
		});
		await render(TransactionReceipts, props([receipt('photo')]));
		await page.getByRole('button', { name: m.receipts_delete_aria({ name: 'photo.png' }) }).click();
		await page.getByRole('dialog').getByRole('button', { name: m.common_delete() }).click();
		await expect
			.element(page.getByRole('dialog').getByRole('alert'))
			.toHaveTextContent(m.receipts_error_delete_failed());
		expect(invalidateAll).not.toHaveBeenCalled();
	});

	it('takes a receipt deleted meanwhile for deleted: the window closes, the focus is kept', async () => {
		serve(() => refusal('Refusé.'));
		const { rerender } = await render(TransactionReceipts, props([receipt('photo')]));
		invalidateAll.mockImplementationOnce(() => rerender(props()));
		await page.getByRole('button', { name: m.receipts_delete_aria({ name: 'photo.png' }) }).click();
		await page.getByRole('dialog').getByRole('button', { name: m.common_delete() }).click();
		await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
		await vi.waitFor(() =>
			expect(document.activeElement).toBe(document.querySelector('[data-testid=receipts]'))
		);
	});

	it('says a file is missing, and offers neither to open nor to download it', async () => {
		await render(TransactionReceipts, props([receipt('photo', { available: false })]));
		await expect.element(page.getByText(m.receipts_file_missing())).toBeVisible();
		expect(document.querySelector('img, a[download]')).toBeNull();
	});

	it('names each refused file, and announces the ones that got in', async () => {
		serve(
			() => refusal('Un.'),
			ok,
			() => refusal('Trois.')
		);
		await render(TransactionReceipts, props());
		choose([file('a.txt'), file('b.png'), file('c.txt')]);
		await expect
			.element(page.getByRole('alert'))
			.toHaveTextContent(line('a.txt', 'Un.') + line('c.txt', 'Trois.'));
		await expect.element(page.getByRole('status')).toHaveTextContent(m.receipts_added_one());
	});

	it('says the first three of many refused files, and the others on demand', async () => {
		serve(() => refusal('Non.'));
		await render(TransactionReceipts, props());
		const names = Array.from({ length: 50 }, (_, i) => `f${i}.txt`);
		choose(names.map((name) => file(name)));
		const more = page.getByRole('button', { name: m.common_see_all({ count: 50 }) });
		await expect.element(more).toBeVisible();
		const said = () => [...document.querySelectorAll('[id^=refused] > span')].map((el) => el.textContent); // prettier-ignore
		expect(said()).toEqual(names.slice(0, 3).map((name) => line(name, 'Non.')));
		await userEvent.click(more);
		expect(said()).toEqual(names.map((name) => line(name, 'Non.')));
	});

	it('goes on after a heavy file that can no longer be read', async () => {
		serve(() => refusal('Perdu.'), ok);
		await render(TransactionReceipts, { ...props(), maxBytes: 1_000_000 });
		const gone = new DOMException('gone', 'NotReadableError');
		const reading = vi.spyOn(Blob.prototype, 'arrayBuffer').mockRejectedValue(gone);
		choose([file('a.jpg', 600_000), file('b.png')]);
		await expect.element(page.getByRole('alert')).toHaveTextContent(line('a.jpg', 'Perdu.'));
		await expect.element(page.getByRole('status')).toHaveTextContent(m.receipts_added_one());
		reading.mockRestore();
	});

	it('hands a refusal to the page once its panel is gone', async () => {
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		vi.stubGlobal('fetch', vi.fn(async () => (await held, refusal('Refusé.')))); // prettier-ignore
		const given = props();
		const { unmount } = await render(TransactionReceipts, given);
		choose([file('a.png')]);
		await unmount();
		release();
		await vi.waitFor(() => expect(given.onLateRefusal).toHaveBeenCalledWith(line('a.png', 'Refusé.'))); // prettier-ignore
	});

	const drop = (target: EventTarget) => {
		const dataTransfer = new DataTransfer();
		dataTransfer.items.add(file('a.pdf'));
		const event = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer });
		target.dispatchEvent(event);
		return event.defaultPrevented;
	};

	it('takes a file dropped anywhere on its section, and never lets one replace the page', async () => {
		const { rerender } = await render(TransactionReceipts, props());
		expect(drop(document.body)).toBe(true);
		expect(sent).toEqual([]);
		expect(drop(document.querySelector('h3')!)).toBe(true);
		await vi.waitFor(() => expect(sent.length).toBe(1));

		await rerender(props(Array.from({ length: 10 }, (_, i) => receipt(`r${i}`))));
		expect(drop(document.querySelector('h3')!)).toBe(true);
		await expect
			.element(page.getByRole('alert'))
			.toHaveTextContent(line('a.pdf', m.receipts_error_too_many({ max: 10 })));
		expect(sent.length).toBe(1);
	});

	it('keeps a refusal on screen when more files are chosen during a send', async () => {
		let release = () => {};
		const held = new Promise<void>((resolve) => (release = resolve));
		const answers = [async () => refusal('Un.'), async () => (await held, ok()), async () => ok()];
		vi.stubGlobal('fetch', vi.fn(() => answers.shift()!())); // prettier-ignore
		await render(TransactionReceipts, props());
		choose([file('a.txt'), file('slow.png')]);
		await expect.element(page.getByRole('alert')).toHaveTextContent(line('a.txt', 'Un.'));
		choose([file('b.png')]);
		await vi.waitFor(() => expect(answers.length).toBe(0));
		release();
		await expect.element(page.getByRole('status')).toHaveTextContent(m.receipts_added_many({ count: 2 })); // prettier-ignore
		await expect.element(page.getByRole('alert')).toHaveTextContent(line('a.txt', 'Un.'));
	});

	it('enlarges a long photo to the width of the window, and a wide one past it', async () => {
		const picture = async (width: number, height: number) => {
			const canvas = new OffscreenCanvas(width, height);
			canvas.getContext('2d')!.fillRect(0, 0, width, height);
			return URL.createObjectURL(await canvas.convertToBlob());
		};
		await page.viewport(390, 844);
		await render(TransactionReceipts, props([receipt('photo')]));
		await page.getByRole('button', { name: m.receipts_open_aria({ name: 'photo.png' }) }).click();
		const img = page.getByRole('img', { name: 'photo.png' }).element() as HTMLImageElement;
		const frame = img.closest<HTMLElement>('[data-testid=receipt-frame]')!;
		for (const [size, least] of [
			[[200, 800], 1],
			[[1600, 800], 2]
		] as const) {
			// prettier-ignore
			img.src = await picture(...(size as readonly [number, number]));
			await img.decode();
			await page.getByRole('button', { name: m.receipts_zoom_in() }).click();
			expect(img.clientWidth / frame.clientWidth).toBeCloseTo(least, 1);
			expect(frame.scrollHeight >= img.clientHeight).toBe(true);
			await page.getByRole('button', { name: m.receipts_zoom_out() }).click();
			expect(img.clientWidth).toBeLessThanOrEqual(frame.clientWidth);
		}
	});

	it('says why nothing more can be added once ten are attached', async () => {
		const ten = Array.from({ length: 10 }, (_, i) => receipt(`r${i}`));
		const { rerender } = await render(TransactionReceipts, props(ten));
		expect(document.querySelector('input[type=file]')).toBeNull();
		await expect.element(page.getByText(m.receipts_error_too_many({ max: 10 }))).toBeVisible();
		await rerender(props(ten.slice(1)));
		expect(document.querySelector('input[type=file]')).not.toBeNull();
	});

	it('gives a phone the camera and the file picker, each at least 44 px high', async () => {
		await page.viewport(390, 844);
		await render(TransactionReceipts, props());
		const labels = [...document.querySelectorAll('label')].filter((el) => el.offsetParent);
		expect(labels.map((el) => [el.textContent!.trim(), el.offsetHeight >= 44])).toEqual([
			[m.receipts_take_photo(), true],
			[m.receipts_choose_file(), true]
		]);
		expect(labels[0].querySelector('input')!.getAttribute('capture')).toBe('environment');
	});

	// #1759: receipts kept with no transaction yet.
	describe('with receipts waiting for a transaction', () => {
		const waiting = (total: number, shown = total): WaitingReceipts => ({
			total,
			receipts: Array.from({ length: shown }, (_, i) => ({
				...receipt(`w${i}`),
				addedAt: new Date('2026-12-30T12:00:00Z')
			}))
		});
		const pick = (count: number) =>
			page.getByRole('button', { name: m.receipts_pick({ count }), exact: true });
		const linkButton = (count: number) =>
			page.getByRole('button', { name: m.receipts_link_count({ count }) });
		const links = () =>
			vi
				.mocked(fetch)
				.mock.calls.map(([url, init]) => [
					url,
					(init!.body as FormData).get('transactionId'),
					(init!.body as FormData).getAll('receiptId')
				]);

		it('offers them only when there are some and a place for one', async () => {
			const { rerender } = await render(TransactionReceipts, props());
			await expect.element(pick(0)).not.toBeInTheDocument();
			await rerender({ ...props(), waiting: waiting(2) });
			await expect.element(pick(2)).toBeVisible();
			const ten = Array.from({ length: 10 }, (_, i) => receipt(`r${i}`));
			await rerender({ ...props(ten), waiting: waiting(2) });
			await expect.element(pick(2)).not.toBeInTheDocument();
		});

		it('links the ones ticked, then closes and gives the focus back to the section', async () => {
			await render(TransactionReceipts, { ...props(), waiting: waiting(3) });
			await pick(3).click();
			await expect
				.element(page.getByRole('dialog').getByText('Librairie · -23,80 €'))
				.toBeVisible();
			await page.getByText('w0.png').click();
			await page.getByText('w1.png').click();
			await page.getByText('w2.png').click();
			await page.getByText('w1.png').click();
			await linkButton(2).click();
			await vi.waitFor(() => expect(links()).toEqual([['?/linkReceipts', 'tx-1', ['w0', 'w2']]]));
			await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
			await vi.waitFor(() =>
				expect(document.activeElement).toBe(document.querySelector('[data-testid=receipts]'))
			);
			expect(invalidateAll).toHaveBeenCalledTimes(1);
		});

		it('sends nothing with none ticked, nor with more than the places left', async () => {
			const nine = Array.from({ length: 9 }, (_, i) => receipt(`r${i}`));
			await render(TransactionReceipts, { ...props(nine), waiting: waiting(2) });
			await pick(2).click();
			const button = page.getByRole('button', { name: m.receipts_link(), exact: true });
			await expect.element(button).toHaveAttribute('aria-disabled', 'true');
			await page.getByText('w0.png').click();
			await expect.element(linkButton(1)).not.toHaveAttribute('aria-disabled', 'true');
			await page.getByText('w1.png').click();
			await expect.element(linkButton(2)).toHaveAttribute('aria-disabled', 'true');
			await expect
				.element(page.getByRole('dialog').getByText(m.receipts_error_too_many({ max: 10 })))
				.toBeVisible();
			expect(sent).toEqual([]);
		});

		it('keeps the window open on a refusal, and says why', async () => {
			serve(() => refusal('Refusé.'));
			await render(TransactionReceipts, { ...props(), waiting: waiting(1) });
			await pick(1).click();
			await page.getByText('w0.png').click();
			await linkButton(1).click();
			await expect
				.element(page.getByRole('dialog').getByRole('alert'))
				.toHaveTextContent('Refusé.');
			// Some may have been linked before the refusal.
			expect(invalidateAll).toHaveBeenCalledTimes(1);
		});

		it('says the answer was lost without reloading a page the network cannot give, then links again', async () => {
			serve(() => {
				throw new TypeError('network');
			}, ok);
			await render(TransactionReceipts, { ...props(), waiting: waiting(1) });
			await pick(1).click();
			await page.getByText('w0.png').click();
			await linkButton(1).click();
			await expect
				.element(page.getByRole('dialog').getByRole('alert'))
				.toHaveTextContent(m.receipts_error_link_failed());
			expect(invalidateAll).not.toHaveBeenCalled();
			await linkButton(1).click();
			await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
			await expect.element(page.getByText(m.receipts_added_one())).toBeInTheDocument();
		});

		it('hands a refusal to the page once its panel is gone', async () => {
			let release = () => {};
			const held = new Promise<void>((resolve) => (release = resolve));
			vi.stubGlobal(
				'fetch',
				vi.fn(async () => (await held, refusal('Refusé.')))
			);
			const given = { ...props(), waiting: waiting(1) };
			const { unmount } = await render(TransactionReceipts, given);
			await pick(1).click();
			await page.getByText('w0.png').click();
			await linkButton(1).click();
			await unmount();
			release();
			await vi.waitFor(() => expect(given.onLateRefusal).toHaveBeenCalledWith('Refusé.'));
		});

		it('closes on Escape without the screen behind hearing it', async () => {
			const behind = vi.fn();
			window.addEventListener('keydown', behind);
			await render(TransactionReceipts, { ...props(), waiting: waiting(1) });
			await pick(1).click();
			await userEvent.keyboard('{Escape}');
			await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
			expect(behind).not.toHaveBeenCalled();
			window.removeEventListener('keydown', behind);
		});

		it('says so when it shows only the most recent', async () => {
			await render(TransactionReceipts, { ...props(), waiting: waiting(120, 3) });
			await pick(120).click();
			await expect.element(page.getByText(m.receipts_pick_recent({ count: 3 }))).toBeVisible();
		});
	});

	describe('one linked by mistake (#1759)', () => {
		const unlink = page.getByRole('button', { name: m.receipts_unlink_aria({ name: 'bill.png' }) });
		const undo = page.getByRole('button', { name: m.transactions_accepted_undo() });
		const posted = () => sent.map(({ url, fields }) => [url, fields]);
		const names = { transactionId: 'tx-1', receiptId: 'bill' };

		it('is let go by one press, and taken back by another', async () => {
			const { rerender } = await render(TransactionReceipts, props([receipt('bill')]));
			await unlink.click();
			await expect.element(page.getByText(m.receipts_unlink_done())).toBeVisible();
			expect(posted()).toEqual([['?/unlinkReceipt', names]]);
			expect(document.activeElement).toBe(document.querySelector('[data-testid=receipts]'));
			await rerender(props());
			await undo.click();
			await expect.element(undo).not.toBeInTheDocument();
			expect(posted().slice(1)).toEqual([['?/linkReceipts', names]]);
			expect(invalidateAll).toHaveBeenCalledTimes(2);
		});

		it('is no longer said to be let go once it is chosen again, or once the undo is refused', async () => {
			const { rerender } = await render(TransactionReceipts, props([receipt('bill')]));
			const back = { ...receipt('bill'), addedAt: new Date('2026-12-30') };
			const banner = page.getByText(m.receipts_unlink_done());
			await unlink.click();
			await rerender({ ...props(), waiting: { total: 1, receipts: [back] } });
			await expect.element(banner).toBeVisible();
			await page.getByRole('button', { name: m.receipts_pick({ count: 1 }) }).click();
			await page.getByText('bill.png').click();
			await page.getByRole('button', { name: m.receipts_link_count({ count: 1 }) }).click();
			await expect.element(banner).not.toBeInTheDocument();

			await rerender(props([receipt('bill')]));
			await unlink.click();
			await expect.element(banner).toBeVisible();
			serve(() => refusal('Refusé.'));
			await undo.click();
			await expect.element(page.getByRole('alert')).toHaveTextContent('Refusé.');
			await expect.element(banner).not.toBeInTheDocument();
		});

		it('says why when it stays, and claims nothing', async () => {
			serve(() => refusal('Refusé.'));
			await render(TransactionReceipts, props([receipt('bill')]));
			await unlink.click();
			await expect.element(page.getByRole('alert')).toHaveTextContent('Refusé.');
			await expect.element(undo).not.toBeInTheDocument();
		});

		it('says the answer was lost without reloading a page the network cannot give', async () => {
			serve(() => {
				throw new TypeError('network');
			});
			await render(TransactionReceipts, props([receipt('bill')]));
			await unlink.click();
			await expect.element(page.getByRole('alert')).toHaveTextContent(m.receipts_unlink_failed());
			expect(invalidateAll).not.toHaveBeenCalled();
		});
	});
});
