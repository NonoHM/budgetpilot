import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { zipSync } from 'fflate';
import '../../../routes/layout.css';
import { overwriteGetLocale } from '$lib/paraglide/runtime';
import * as m from '$lib/paraglide/messages';
import type { ExportFormat } from '$lib/domain/exportFormats';
import { EXPORT_FORMAT_TEXT } from './formatText';
import ExportDialog, { type ExportSource } from './ExportDialog.svelte';

type Leaving = { type: string; to: { url: URL } | null };
const navigation = vi.hoisted(() => ({ leave: (() => {}) as (leaving: Leaving) => void }));
vi.mock('$app/navigation', async () => ({
	...(await import('$lib/testing/navigationStub')),
	beforeNavigate: (callback: typeof navigation.leave) => (navigation.leave = callback)
}));

// A second format, as #1721 will register it: the list is only shown from two on.
const XLSX = 'xlsx' as ExportFormat;
const TWO = [XLSX, 'csv'] as const;
Object.assign(EXPORT_FORMAT_TEXT, {
	[XLSX]: { label: 'Excel', hint: () => 'Trier et calculer' }
});

const list = (over: Partial<Extract<ExportSource, { kind: 'list' }>> = {}): ExportSource => ({
	kind: 'list',
	count: 1284,
	filters: ['Dépenses', '1 oct. – 27 déc. 2026', 'Alimentation', 'Compte joint'],
	rows: 'category=Alimentation&account=account-1',
	severalAccounts: false,
	cutsSplits: false,
	...over
});
const choose: ExportSource = {
	kind: 'choose',
	accounts: [
		{ id: 'account-1', name: 'Compte courant' },
		{ id: 'account-2', name: 'Livret A' }
	],
	todayIso: '2026-12-28'
};

type Reply = Response | Promise<Response>;
let requests: URL[] = [];
const exports = () => requests.filter(({ pathname }) => !pathname.endsWith('/count'));
let answerCount: (url: URL) => Reply;
let answerFile: (url: URL, signal: AbortSignal) => Reply;
let saved: { name: string; text: Promise<string> }[] = [];

const file = () =>
	new Response('date;libelle', {
		headers: { 'content-disposition': 'attachment; filename="budgetpilot-transactions.csv"' }
	});
const refused = (status: number, message: string) => Response.json({ message }, { status });

beforeEach(() => {
	overwriteGetLocale(() => 'fr');
	document.cookie = 'bp-export=; path=/; max-age=0';
	requests = [];
	saved = [];
	answerCount = () => Response.json({ count: 38 });
	answerFile = file;
	vi.spyOn(window, 'fetch').mockImplementation(async (input, init) => {
		const url = new URL(String(input), location.href);
		requests.push(url);
		return url.pathname.endsWith('/count')
			? answerCount(url)
			: answerFile(url, init!.signal as AbortSignal);
	});
	const blobs = new Map<string, Blob>();
	vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
		blobs.set('blob:one', blob as Blob);
		return 'blob:one';
	});
	vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
		this: HTMLAnchorElement
	) {
		saved.push({ name: this.download, text: blobs.get(this.href)!.text() });
	});
});
afterEach(async () => {
	vi.restoreAllMocks();
	await page.viewport(1280, 800);
});

async function show(source: ExportSource, formats: readonly ExportFormat[] = TWO) {
	const onClose = vi.fn();
	const screen = await render(ExportDialog, {
		open: true,
		onClose,
		onReopen: vi.fn(),
		source,
		formats
	});
	return { onClose, screen };
}
const submit = () => page.getByRole('button', { name: /^Exporter/ });
const dialog = () => page.getByRole('dialog');

describe('opened from the list', () => {
	it('says how many transactions leave and every filter in force', async () => {
		await show(list());
		await expect.element(page.getByText(/^1\s284 transactions$/)).toBeVisible();
		await expect
			.element(page.getByText('Dépenses · 1 oct. – 27 déc. 2026 · Alimentation · Compte joint'))
			.toBeVisible();
		expect(exports()).toEqual([]);
	});

	it('leaves out of its count what the file leaves out (#1816)', async () => {
		answerCount = () => Response.json({ count: null, elsewhere: 1 });
		const { screen } = await show(list({ count: 3 }));
		await expect.element(page.getByText('2 transactions', { exact: true })).toBeVisible();
		await screen.unmount();
		await show(list({ count: 1 }));
		await expect.element(page.getByText(m.export_empty())).toBeVisible();
	});

	it('is singular for one', async () => {
		await show(list({ count: 1 }));
		await expect.element(page.getByText('1 transaction', { exact: true })).toBeVisible();
	});

	it('opens on the chosen format, and Enter exports it', async () => {
		const { onClose } = await show(list());
		await expect.element(page.getByRole('radio', { name: /Excel/ })).toHaveFocus();

		await userEvent.keyboard('{ArrowDown}{Enter}');

		await expect.poll(() => onClose.mock.calls.length).toBe(1);
		expect(exports().map(({ pathname, search }) => pathname + search)).toEqual([
			'/transactions/export?category=Alimentation&account=account-1&format=csv'
		]);
		expect([saved[0].name, await saved[0].text]).toEqual([
			'budgetpilot-transactions.csv',
			'date;libelle'
		]);
	});

	it('draws the check under a finger, and only shows it on opening and with the arrow keys', async () => {
		await show(list());
		const drawn = () => document.querySelectorAll('fieldset .draw-check').length;
		const shown = () => document.querySelectorAll('fieldset [data-icon="check"]').length;
		expect([shown(), drawn()]).toEqual([1, 0]);
		await page.getByText('Pour un autre logiciel').click();
		await expect.poll(() => [shown(), drawn()]).toEqual([1, 1]);
		await userEvent.keyboard('{ArrowUp}');
		await expect.element(page.getByRole('radio', { name: /Excel/ })).toBeChecked();
		expect([shown(), drawn()]).toEqual([1, 0]);
	});

	it('opens again on the last format exported', async () => {
		const { onClose, screen } = await show(list());
		await page.getByText('Pour un autre logiciel').click();
		await submit().click();
		await expect.poll(() => onClose.mock.calls.length).toBe(1);
		await screen.unmount();

		await show(list());
		await expect.element(page.getByRole('radio', { name: /CSV/ })).toBeChecked();
	});

	describe('with the formats of other apps', () => {
		const ALL = [...TWO, 'ofx', 'qif', 'json'] as const;
		const more = () => page.getByRole('button', { name: /^Autres formats/ });
		const shown = () =>
			page
				.getByRole('radio')
				.elements()
				.map((radio) => (radio as HTMLInputElement).value);

		it('folds them under a row that names them, then the one chosen', async () => {
			await show(list(), ALL);
			expect(shown()).toEqual(['xlsx', 'csv']);
			await expect.element(more()).toHaveAccessibleName('Autres formats OFX, QIF, JSON');

			await more().click();
			expect(shown()).toEqual(ALL);
			await page.getByText('Autre appli, sans catégories').click();
			await more().click();
			expect(shown()).toEqual(['xlsx', 'csv']);
			await expect.element(more()).toHaveAccessibleName('Autres formats OFX');

			await submit().click();
			await expect.poll(() => requests.at(-1)?.searchParams.get('format')).toBe('ofx');
		});

		it('stays unfolded when the choice goes back above', async () => {
			await show(list(), ALL);
			await more().click();
			await page.getByText('Ancien logiciel, sans devise').click();
			await page.getByText('Trier et calculer').click();
			await expect.element(page.getByRole('radio', { name: /Excel/ })).toBeChecked();
			expect(shown()).toEqual(ALL);
		});

		it('opens unfolded, on the format kept from last time', async () => {
			document.cookie = 'bp-export=qif; path=/';
			await show(list(), ALL);
			await expect.element(page.getByRole('radio', { name: /QIF/ })).toHaveFocus();
		});

		const note = () => document.querySelector('form fieldset + p[aria-live]')?.textContent;
		it('says what the format leaves behind, and only what applies', async () => {
			await show(list(), ALL);
			expect(note()).toBe('');
			await more().click();
			await page.getByText('Autre appli, sans catégories').click();
			await expect.poll(note).toBe('Sans étiquettes, notes ni répartitions.');
			await page.getByText('Ancien logiciel, sans devise').click();
			await expect.poll(note).toBe('Sans étiquettes.');
		});

		it('says that accounts are kept apart, and that a split leaves whole', async () => {
			document.cookie = 'bp-export=qif; path=/';
			await show(list({ severalAccounts: true, cutsSplits: true }), ALL);
			await expect
				.poll(note)
				.toBe(
					"Sans étiquettes. Un fichier par compte, dans un ZIP s'il y en a plusieurs. " +
						'Transactions réparties exportées en entier : le total peut différer de la liste.'
				);
		});

		it('says that JSON is no backup and keeps splits whole, in one file for all accounts', async () => {
			document.cookie = 'bp-export=json; path=/';
			await show(list({ severalAccounts: true, cutsSplits: true }), ALL);
			await expect
				.poll(note)
				.toBe(
					'Pas une sauvegarde : restauration impossible. ' +
						'Transactions réparties exportées en entier : le total peut différer de la liste.'
				);
		});

		it('says that accounts are kept apart until one is chosen in Settings', async () => {
			document.cookie = 'bp-export=ofx; path=/';
			await show(choose, ALL);
			await expect.poll(note).toMatch(/Un fichier par compte/);
			await page.getByRole('combobox', { name: 'Compte' }).click();
			await page.getByRole('option', { name: 'Livret A' }).click();
			await expect.poll(note).toBe('Sans étiquettes, notes ni répartitions.');
		});
	});

	it('offers nothing to choose or to press when there is nothing to export', async () => {
		await show(list({ count: 0 }));
		await expect.element(page.getByText('Aucune transaction à exporter')).toBeVisible();
		expect(page.getByRole('radio').elements()).toEqual([]);
		expect(submit().elements()).toEqual([]);
		await expect
			.element(dialog().getByRole('button', { name: 'Fermer', exact: true }))
			.toBeVisible();
	});

	it('shows no list of one: the button names the only format and holds the focus', async () => {
		await show(list(), ['csv']);
		expect(page.getByRole('radio').elements()).toEqual([]);
		await expect.element(page.getByRole('button', { name: 'Exporter en CSV' })).toHaveFocus();
	});
});

describe('while and after the file is asked for', () => {
	it('keeps the button the same width, and asks once', async () => {
		let release!: (response: Response) => void;
		answerFile = () => new Promise((resolve) => (release = resolve));
		const { onClose } = await show(list());
		const button = submit().element();
		const resting = button.getBoundingClientRect().width;

		await submit().click();
		await expect.element(button).toHaveAttribute('aria-busy', 'true');
		expect(button.getBoundingClientRect().width).toBeCloseTo(resting, 1);
		(button as HTMLElement).click();
		expect(exports()).toHaveLength(1);
		expect(onClose).not.toHaveBeenCalled();

		release(file());
		await expect.poll(() => onClose.mock.calls.length).toBe(1);
	});

	it.each([
		['the limit', () => refused(429, "Trop d'exports à la suite."), "Trop d'exports à la suite."],
		['a crash', () => refused(500, 'Internal Error'), "L'export a échoué. Réessayer."],
		['no network', () => Promise.reject(new TypeError('x')), "L'export a échoué. Réessayer."]
	])('shows a refusal in place, choices kept: %s', async (_, answer, sentence) => {
		answerFile = answer;
		const { onClose } = await show(list());
		await page.getByText('Pour un autre logiciel').click();
		await submit().click();

		await expect.element(page.getByRole('alert')).toMatchTextContent(sentence);
		await expect.element(page.getByRole('radio', { name: /CSV/ })).toBeChecked();
		await expect.element(submit()).toBeEnabled();
		expect([onClose.mock.calls.length, saved.length]).toEqual([0, 0]);
	});

	it('gives the file up when closed on the way', async () => {
		let asked!: AbortSignal;
		answerFile = (_, signal) => {
			asked = signal;
			return new Promise((_resolve, reject) =>
				signal.addEventListener('abort', () => reject(signal.reason))
			);
		};
		const { screen } = await show(list());
		await submit().click();
		await expect.poll(() => asked).toBeDefined();
		await screen.rerender({ open: false });
		await expect.poll(() => asked.aborted).toBe(true);
		expect(saved).toEqual([]);
	});
});

describe('with receipts', () => {
	const box = () => page.getByRole('checkbox');
	const found = (count: number, bytes: number) => () =>
		Response.json({ count: 38, receipts: { count, bytes } });

	it.each([
		['none', found(0, 0)],
		['an answer that failed', () => refused(500, 'Internal Error')]
	])('offers nothing when the count says %s', async (_, answer) => {
		answerCount = answer;
		await show(choose);
		await expect.poll(() => requests.length).toBe(1);
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(box().elements()).toEqual([]);
	});

	it.each([
		['the list', list(), 'category=Alimentation&account=account-1'],
		['Settings', choose, 'from=2026-01-01&to=2026-12-31']
	])(
		'says how many and how heavy, and leaves them out until ticked: %s',
		async (_, source, rows) => {
			answerCount = found(1284, 12_340_000);
			const { onClose, screen } = await show(source);
			await expect.element(box()).toHaveAccessibleName(/^Avec justificatifs \(1\s284\) ZIP, environ 12\sMo$/); // prettier-ignore
			await expect.element(box()).not.toBeChecked();
			await submit().click();
			await expect.poll(() => onClose.mock.calls.length).toBe(1);
			await box().click();
			await submit().click();
			await expect.poll(() => onClose.mock.calls.length).toBe(2);
			expect(exports().map(({ search }) => search)).toEqual([
				`?${rows}&format=xlsx`,
				`?${rows}&format=xlsx&receipts=1`
			]);
			await screen.unmount();
		}
	);

	it('still sends the tick while another choice is being counted', async () => {
		answerCount = (url) =>
			url.searchParams.has('account') ? new Promise<Response>(() => {}) : found(2, 5000)();
		await show(choose);
		await box().click();
		await page.getByRole('combobox', { name: 'Compte' }).click();
		await page.getByRole('option', { name: 'Livret A' }).click();
		// Still there to be seen and unticked, without the figures of the last choice.
		await expect.element(box()).toHaveAccessibleName('Avec justificatifs');
		await expect.element(box()).toBeChecked();
		await submit().click();
		await expect.poll(() => exports().at(-1)?.searchParams.get('receipts')).toBe('1');
	});

	it('sends no tick that is no longer on the screen, and forgets it once closed', async () => {
		answerCount = (url) =>
			url.searchParams.has('account') ? refused(500, 'Internal Error') : found(2, 5000)();
		const { screen, onClose } = await show(choose);
		await box().click();
		await page.getByRole('combobox', { name: 'Compte' }).click();
		await page.getByRole('option', { name: 'Livret A' }).click();
		await expect.element(box()).not.toBeInTheDocument();
		await submit().click();
		await expect.poll(() => exports().length).toBe(1);
		expect(exports()[0].searchParams.has('receipts')).toBe(false);

		answerCount = found(2, 5000);
		await screen.rerender({ open: false, onClose, source: choose });
		await screen.rerender({ open: true, onClose, source: list() });
		await expect.element(box()).not.toBeChecked();
	});

	describe('and their photos', () => {
		const holding =
			(photos: number, heic = 0) =>
			() =>
				Response.json({ count: 38, receipts: { count: 9, photos, heic, bytes: 5000 } });
		const photoFormat = () => page.getByRole('combobox', { name: 'Format des photos' });
		const pickPhotos = async (label: string) => {
			await photoFormat().click();
			await page.getByRole('option', { name: label }).click();
		};
		const forget = () => (document.cookie = 'bp-export-photos=; path=/; max-age=0');
		beforeEach(forget);
		afterEach(forget);

		it('offers their format once the box is ticked, as stored unless chosen', async () => {
			answerCount = holding(3);
			const { onClose } = await show(list());
			await expect.element(box()).toBeVisible();
			expect(photoFormat().elements()).toEqual([]);
			await box().click();
			await expect.element(photoFormat()).toHaveTextContent('Original');
			await submit().click();
			await expect.poll(() => onClose.mock.calls.length).toBe(1);
			expect(exports()[0].searchParams.has('photos')).toBe(false);
		});

		it('offers nothing when no receipt is a photo it can turn', async () => {
			answerCount = holding(0, 2);
			await show(list());
			await box().click();
			await new Promise((resolve) => setTimeout(resolve, 100));
			expect(photoFormat().elements()).toEqual([]);
		});

		it('turns them, says which stay, and opens again on that format', async () => {
			answerCount = holding(1, 1);
			const canvas = Object.assign(document.createElement('canvas'), { width: 40, height: 40 });
			canvas.getContext('2d')!.fillRect(0, 0, 40, 40);
			const webp = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/webp'));
			const zip = zipSync({ 'J/a.webp': new Uint8Array(await webp.arrayBuffer()) });
			answerFile = () => new Response(zip, { headers: { 'content-disposition': 'attachment; filename="a.zip"' } }); // prettier-ignore
			const { onClose, screen } = await show(list());
			await box().click();
			expect(page.getByText('Les photos HEIC restent').elements()).toEqual([]);
			await pickPhotos('JPEG');
			await expect.element(page.getByText('Les photos HEIC restent en HEIC.')).toBeVisible();
			await submit().click();
			await expect.poll(() => onClose.mock.calls.length).toBe(1);
			expect(exports()[0].search).toMatch(/&receipts=1&photos=jpeg$/);
			expect(await saved[0].text).toContain('J/a.jpg');
			await screen.unmount();

			await show(list());
			await box().click();
			await expect.element(photoFormat()).toHaveTextContent('JPEG');
		});

		it('sends the format it remembers, even pressed before the browser has said what it encodes', async () => {
			document.cookie = 'bp-export-photos=jpeg; path=/';
			answerCount = holding(1);
			answerFile = () => new Response(zipSync({ 'J/a.pdf': new Uint8Array(9) }));
			let release = () => {};
			const held = new Promise<void>((done) => (release = done));
			const real = window.createImageBitmap;
			vi.spyOn(window, 'createImageBitmap').mockImplementation(async (...asked: unknown[]) => {
				await held;
				return real(...(asked as [Blob]));
			});
			const { onClose } = await show(list());
			await box().click();
			await submit().click();
			expect(exports()).toEqual([]);
			release();
			await expect.poll(() => onClose.mock.calls.length).toBe(1);
			expect(exports()[0].searchParams.get('photos')).toBe('jpeg');
		});

		it('stays open and says what to choose when one cannot be turned', async () => {
			answerCount = holding(1);
			answerFile = () => new Response(zipSync({ 'J/a.webp': new Uint8Array(9) }));
			const { onClose } = await show(list());
			await box().click();
			await pickPhotos('JPEG');
			await submit().click();
			await expect
				.element(page.getByRole('alert'))
				.toHaveTextContent('Une photo ne peut pas être convertie. Choisir le format « Original ».');
			expect([onClose.mock.calls.length, saved.length]).toEqual([0, 0]);
			await pickPhotos('Original');
			await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
		});

		it('still sends the format while another choice is being counted', async () => {
			answerCount = (url) =>
				url.searchParams.has('account') ? new Promise<Response>(() => {}) : holding(2)();
			await show(choose);
			await box().click();
			await pickPhotos('WebP');
			await page.getByRole('combobox', { name: 'Compte' }).click();
			await page.getByRole('option', { name: 'Livret A' }).click();
			await expect.element(photoFormat()).toHaveTextContent('WebP');
			await submit().click();
			await expect.poll(() => exports().at(-1)?.searchParams.get('photos')).toBe('webp');
		});
	});

	it('says that the receipts are too heavy before the export is asked for', async () => {
		answerCount = found(900, 1_024_000_001);
		await show(list());
		await expect.element(submit()).toBeEnabled();
		await box().click();
		await expect
			.element(page.getByRole('alert').getByText('de justificatifs au plus'))
			.toBeVisible();
		await expect.element(submit()).toBeDisabled();
		await box().click();
		await expect.element(submit()).toBeEnabled();
	});

	it.each([320, 390, 1280])('keeps the row on one line at %i', async (width) => {
		await page.viewport(width, 844);
		answerCount = found(5000, 999_900_000);
		await show(list());
		const row = (await vi.waitUntil(() =>
			document.querySelector('label:has(input[type=checkbox])')
		))!;
		expect(row.getBoundingClientRect().height).toBeLessThanOrEqual(48);
		for (const text of [/^\(5\s000\)$/, /^ZIP, environ/]) {
			const part = page.getByText(text).element() as HTMLElement;
			expect(part.scrollWidth).toBeLessThanOrEqual(part.clientWidth + 1);
			expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(width);
		}
	});
});

async function choosePeriod(name: string) {
	await page.getByRole('combobox', { name: 'Période' }).click();
	await page.getByRole('option', { name, exact: true }).click();
}

describe('opened from Settings', () => {
	it('counts the period and the account chosen', async () => {
		answerCount = (url) =>
			Response.json({ count: url.searchParams.get('account') === 'account-2' ? 3 : 38 });
		await show(choose);
		await expect.element(page.getByText('38 transactions')).toBeVisible();
		await page.getByRole('combobox', { name: 'Compte' }).click();
		await page.getByRole('option', { name: 'Livret A' }).click();
		await expect.element(page.getByText('3 transactions', { exact: true })).toBeVisible();
		await choosePeriod('Toujours');
		await expect
			.poll(() => requests.map(({ search }) => search))
			.toEqual([
				'?from=2026-01-01&to=2026-12-31',
				'?from=2026-01-01&to=2026-12-31&account=account-2',
				'?account=account-2'
			]);
	});

	it('never shows the count of the choice before', async () => {
		let release!: (response: Response) => void;
		answerCount = (url) =>
			url.searchParams.has('account')
				? new Promise((resolve) => (release = resolve))
				: Response.json({ count: 38 });
		await show(choose);
		await expect.element(page.getByText('38 transactions')).toBeVisible();
		await page.getByRole('combobox', { name: 'Compte' }).click();
		await page.getByRole('option', { name: 'Livret A' }).click();
		await expect.element(page.getByText('38 transactions')).not.toBeInTheDocument();
		await expect.poll(() => release).toBeDefined();
		release(Response.json({ count: 0 }));
		await expect.element(page.getByText('Aucune transaction à exporter')).toBeVisible();
	});

	it('gives up the file of a choice that changed on the way', async () => {
		let asked!: AbortSignal;
		answerFile = (_, signal) => {
			asked = signal;
			return new Promise((_resolve, reject) =>
				signal.addEventListener('abort', () => reject(signal.reason))
			);
		};
		const { onClose } = await show(choose);
		await submit().click();
		await expect.poll(() => asked).toBeDefined();
		await choosePeriod('Toujours');
		await expect.poll(() => asked.aborted).toBe(true);
		await expect.element(submit()).toHaveAttribute('aria-busy', 'false');
		expect([onClose.mock.calls.length, saved.length]).toEqual([0, 0]);
	});

	it('stays open on a picked start after the typed end, and says so', async () => {
		await show(choose);
		await choosePeriod('Autre période');
		await page.getByLabelText('Au', { exact: true }).fill('10/12/2026');
		await day(15).click();
		await expect.element(page.getByText('La fin est avant le début.')).toBeVisible();
	});

	it('drops a refusal once another choice is made', async () => {
		answerFile = () => refused(429, "Trop d'exports à la suite.");
		await show(choose);
		await submit().click();
		await expect.element(page.getByRole('alert')).toBeVisible();
		await choosePeriod('Toujours');
		await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
	});

	it('asks for no account when there is one, and gives the period its row', async () => {
		await show({ ...choose, accounts: choose.accounts.slice(0, 1) } as ExportSource);
		expect(page.getByRole('combobox', { name: 'Compte' }).elements()).toEqual([]);
		const field = page.getByRole('combobox', { name: 'Période' }).element();
		expect(field.getBoundingClientRect().width).toBeGreaterThan(
			document.querySelector('[role=radiogroup], fieldset')!.getBoundingClientRect().width - 2
		);
	});

	it('advises another choice only while there is one to make', async () => {
		answerCount = () => Response.json({ count: 0 });
		await show(choose);
		const advice = page.getByText('Choisir une autre période ou un autre compte.');
		await expect.element(advice).toBeVisible();
		await choosePeriod('Toujours');
		await expect.element(page.getByText('Aucune transaction à exporter')).toBeVisible();
		await expect.element(advice).not.toBeInTheDocument();
	});

	it('cuts a long account name instead of growing the field', async () => {
		await page.viewport(390, 844);
		const name = 'Assurance vie Horizon Patrimoine de la famille Mercier';
		await show({
			...choose,
			accounts: [...choose.accounts, { id: 'account-3', name }]
		} as ExportSource);
		const field = page.getByRole('combobox', { name: 'Compte' });
		await field.click();
		await page.getByRole('option', { name }).click();
		const text = field.element().querySelector('span')!.getBoundingClientRect();
		expect(text.height).toBeLessThanOrEqual(24);
	});

	it('still exports when the count cannot be read', async () => {
		answerCount = () => refused(500, 'Internal Error');
		const { onClose } = await show(choose);
		await submit().click();
		await expect.poll(() => onClose.mock.calls.length).toBe(1);
	});

	const day = (n: number) =>
		page.getByRole('gridcell', { name: new RegExp(`\\b${n} décembre`) }).first();

	it('asks for the dates alone, restarts on an earlier day, folds on the second', async () => {
		await show(choose);
		await choosePeriod('Autre période');
		expect(page.getByRole('radio').elements()).toEqual([]);
		await expect.element(submit()).toBeDisabled();

		await day(20).click();
		await day(10).click();
		await expect.element(submit()).toBeDisabled();
		await day(15).click();

		const fold = page.getByRole('button', { name: /^Dates/ });
		await expect.element(fold).toHaveAttribute('aria-expanded', 'false');
		await expect.element(fold).toHaveFocus();
		await expect.element(fold).toMatchTextContent(/10.*15 déc\. 2026/);
		await expect.element(page.getByRole('radio', { name: /Excel/ })).toBeInTheDocument();
		await expect.poll(() => requests.at(-1)?.search).toBe('?from=2026-12-10&to=2026-12-15');
	});

	it('rings a day only once the focus is on it', async () => {
		await show(choose);
		await choosePeriod('Autre période');
		const today = document.querySelector<HTMLElement>('[data-bits-day][data-focused]')!;
		expect(getComputedStyle(today).boxShadow).toBe('none');
		today.focus();
		expect(getComputedStyle(today).boxShadow).not.toBe('none');
	});

	it('takes typed dates, and refuses an end before the start', async () => {
		await show(choose);
		await choosePeriod('Autre période');
		await page.getByLabelText('Du', { exact: true }).fill('05/03/2026');
		await page.getByLabelText('Au', { exact: true }).fill('01/03/2026');
		await expect.element(page.getByText('La fin est avant le début.')).toBeVisible();
		await expect.element(submit()).toBeDisabled();

		await page.getByLabelText('Au', { exact: true }).fill('09/03/2026');
		await expect.element(submit()).toBeEnabled();
		await expect.poll(() => requests.at(-1)?.search).toBe('?from=2026-03-05&to=2026-03-09');
	});

	it('fits the calendar on a 320 px screen', async () => {
		await page.viewport(320, 720);
		await show(choose);
		await choosePeriod('Autre période');
		await expect.element(day(15)).toBeVisible();
		const boxes = page
			.getByRole('gridcell')
			.elements()
			.map((el) => el.getBoundingClientRect());
		expect(Math.min(...boxes.map(({ left }) => left))).toBeGreaterThanOrEqual(0);
		expect(Math.max(...boxes.map(({ right }) => right))).toBeLessThanOrEqual(320);
	});
});

describe('left open for another page', () => {
	const to = (path: string, type = 'link') =>
		navigation.leave({ type, to: { url: new URL(path, location.href) } });
	const left = () => window.navigation.currentEntry?.getState();
	const back = async (source: ExportSource) => {
		const onReopen = vi.fn();
		const props = { onClose: vi.fn(), onReopen, source, formats: TWO };
		const screen = await render(ExportDialog, { ...props, open: false });
		if (onReopen.mock.calls.length > 0) await screen.rerender({ ...props, open: true });
		return onReopen;
	};
	afterEach(() => window.navigation.updateCurrentEntry({ state: null }));

	it('opens again on return with its choices, once', async () => {
		answerCount = () =>
			Response.json({ count: 38, receipts: { count: 2, photos: 1, heic: 0, bytes: 1000 } });
		const photoFormat = page.getByRole('combobox', { name: 'Format des photos' });
		const { screen } = await show(choose);
		await page.getByRole('checkbox').click();
		await photoFormat.click();
		await page.getByRole('option', { name: 'JPEG' }).click();
		await page.getByText('CSV', { exact: true }).click();
		await page.getByRole('combobox', { name: 'Compte' }).click();
		await page.getByRole('option', { name: 'Livret A' }).click();
		to('/settings/pdf');
		await screen.unmount();

		expect(await back(choose)).toHaveBeenCalledTimes(1);
		await expect.element(page.getByRole('radio', { name: /CSV/ })).toBeChecked();
		await expect.poll(() => requests.at(-1)?.search).toContain('account=account-2');
		await expect.element(page.getByRole('checkbox')).toBeChecked();
		await expect.element(photoFormat).toHaveTextContent('JPEG');
		expect(left()).toBeNull();
	});

	it('forgets an account deleted in the meantime', async () => {
		window.navigation.updateCurrentEntry({
			state: {
				left: {
					name: 'export',
					choices: {
						format: 'csv',
						period: 'allTime',
						account: 'gone',
						dates: { start: null, end: null }
					}
				}
			}
		});
		await back(choose);
		await expect.poll(() => requests.at(-1)?.pathname).toContain('/count');
		expect(requests.at(-1)?.search).not.toContain('gone');
	});

	it.each([
		['Back, whose entry is already another page', '/reports', 'popstate'],
		['a change of filters', location.pathname + '?q=x', 'goto']
	])('writes nothing on %s', async (_, path, type) => {
		await show(list());
		to(path, type);
		expect(left() ?? null).toBeNull();
	});

	it('is forgotten when the departure was cancelled and the window closed', async () => {
		const { screen } = await show(list());
		to('/settings/pdf');
		expect(left()).not.toBeNull();
		await screen.rerender({ open: false });
		expect(left()).toBeNull();
	});

	it('writes nothing once closed', async () => {
		await back(list());
		to('/reports');
		expect(left() ?? null).toBeNull();
	});
});
