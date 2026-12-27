import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import '../layout.css';
import * as m from '$lib/paraglide/messages';
import { clearPendingDesignation } from '$lib/import/pendingDesignation.svelte';

const navigation = vi.hoisted(() => ({ goto: vi.fn(async () => {}) }));
vi.mock('$app/navigation', async () => ({
	...(await import('$lib/testing/navigationStub')),
	goto: navigation.goto
}));

import Page from './+page.svelte';
import type { PageData } from './$types';

/**
 * #433's auto-path remainder on `/import`: a recognised statement whose dates read both ways.
 *
 * The question is a full-screen step, `DateReadingStep`, as the account's is (#1369). Before 1.6 it
 * arrived as a folded row under a red banner, over a summary saying the file could not be read, and
 * the only primary action on the page led to a list the import had not changed.
 */

const HEADERS = ['Date operation', 'Libelle', 'Montant'];

/** Column 0 ambiguous both ways: 06/01 is the first data row, 07/02 and 08/03 the samples. */
const READING_OFFER = {
	name: 'releve.csv',
	headers: HEADERS,
	samples: [
		['07/02/2026', '08/03/2026', '09/04/2026'],
		['CARREFOUR', 'SNCF', 'EDF'],
		['-12,90', '-45,00', '-83,10']
	],
	firstRow: ['06/01/2026', 'CARREFOUR', '-12,90'],
	detectedHeaderRow: true,
	rowCount: 3,
	dateColumn: 0,
	dateReadings: [
		{
			dayFirst: ['2026-01-06', '2026-02-07', '2026-03-08', '2026-04-09'],
			monthFirst: ['2026-06-01', '2026-07-02', '2026-08-03', '2026-09-04']
		},
		{ dayFirst: [null, null, null, null], monthFirst: [null, null, null, null] },
		{ dayFirst: [null, null, null, null], monthFirst: [null, null, null, null] }
	]
};

const DATA: PageData = { user: null, correction: null } as unknown as PageData;

const FORM = {
	error: m.import_error_ambiguous_date_order(),
	reading: READING_OFFER
} as unknown as Record<string, unknown>;

const REFUSED_SUMMARY = {
	fileName: 'releve.csv',
	profile: 'generic',
	totalRows: 3,
	importedRows: 0,
	invalidRows: 0,
	fileLevelRefusals: 1,
	duplicateRows: 0,
	autoCategorizedRows: 0,
	mirrorRows: 0,
	totalDebitCents: 0,
	totalCreditCents: 0,
	period: null,
	batchId: null,
	invalidRowDetails: [],
	hiddenInvalidRowsCount: 0,
	accountName: null,
	rememberedMapping: false,
	dateOrderDisclosure: null,
	keptAmountSign: null
};

/** This page renders its whole content twice; section 0 is desktop, section 1 is the 390 mount. */
async function mount(width: number) {
	const rendered = await render(Page, { data: DATA, form: FORM as never });
	const sections = rendered.container.querySelectorAll('main > section');
	return {
		section: (width >= 1024 ? sections[0] : sections[1]) as HTMLElement,
		container: rendered.container
	};
}

const file = (name: string) => new File([`a,b,c\n1,2,3\n`], name, { type: 'text/csv' });

/** Puts a file in the picker AND submits, which is what makes the refusal describe that file. */
async function chooseAndSubmit(section: HTMLElement, named = 'releve.csv') {
	const input = section.querySelector('input[type=file]') as HTMLInputElement;
	await userEvent.upload(input, file(named));
	await userEvent.click(section.querySelector('button[type=submit]') as HTMLElement);
}

const step = () => document.querySelector<HTMLElement>('[data-testid="date-reading-step"]');
const answer = (name: RegExp) =>
	page.getByTestId('date-reading-step').getByRole('button', { name });
const back = () => page.getByRole('button', { name: m.import_heading(), exact: true });
const requests = () => vi.mocked(fetch).mock.calls;
const postedOrder = (call: number) =>
	(requests()[call]?.[1]?.body as FormData | undefined)?.get('dateOrder') ?? null;

const questionIn = (section: HTMLElement) =>
	section.querySelector('[data-testid="import-reading-question"]') as HTMLElement | null;

beforeEach(() => {
	clearPendingDesignation();
	vi.clearAllMocks();
	vi.stubGlobal(
		'fetch',
		vi.fn(
			async () =>
				new Response(
					JSON.stringify({ type: 'failure', status: 400, data: '[{"error":1},"Refusé"]' }),
					{ status: 400 }
				)
		)
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('/import asks how to read the dates as a full-screen step', () => {
	for (const [width, height] of [
		[390, 844],
		[1280, 800]
	]) {
		it(`opens on the reply, both answers on screen and no refusal, at ${width}`, async () => {
			// SEPARATES: « the question is its own step » FROM « a folded row under a red banner ».
			await page.viewport(width, height);
			const { section } = await mount(width);
			await chooseAndSubmit(section);

			await expect
				.element(page.getByRole('heading', { name: m.import_datesheet_title(), level: 1 }))
				.toHaveFocus();
			for (const name of [/^Jour puis mois/, /^Mois puis jour/]) {
				const box = answer(name).element().getBoundingClientRect();
				expect(box.top).toBeGreaterThanOrEqual(0);
				expect(box.bottom).toBeLessThanOrEqual(height);
			}
			expect(section.offsetParent).toBeNull();
			expect(document.body.textContent).not.toContain(m.import_error_ambiguous_date_order());
		});
	}

	// The file's own dates under each order are what a member can recognise. The whole line is
	// compared: a raw value beside its neighbour's conversion would pass any substring.
	it('shows the same dates read each way, and marks neither', async () => {
		await page.viewport(1280, 800);
		const { section } = await mount(1280);
		await chooseAndSubmit(section);
		await expect.poll(step).not.toBeNull();

		const lines = (name: RegExp) =>
			[...answer(name).element().querySelectorAll('[data-testid="date-reading-line"]')].map(
				(line) => line.textContent?.replace(/\s+/g, ' ').trim()
			);
		expect(lines(/^Jour puis mois/)).toEqual([
			'06/01/2026 → 6 janvier 2026',
			'07/02/2026 → 7 février 2026',
			'08/03/2026 → 8 mars 2026'
		]);
		expect(lines(/^Mois puis jour/)).toEqual([
			'06/01/2026 → 1 juin 2026',
			'07/02/2026 → 2 juillet 2026',
			'08/03/2026 → 3 août 2026'
		]);
		expect(step()!.querySelectorAll('[aria-current]')).toHaveLength(0);
	});

	// Two payments on one day are two cells and one piece of evidence.
	it('shows a date written twice once', async () => {
		await page.viewport(1280, 800);
		const column = READING_OFFER.dateColumn;
		const samples = READING_OFFER.samples.map((cells, index) =>
			index === column ? [READING_OFFER.firstRow[column], ...cells.slice(1)] : cells
		);
		const rendered = await render(Page, {
			data: DATA,
			form: { ...FORM, reading: { ...READING_OFFER, samples } } as never
		});
		await chooseAndSubmit(rendered.container.querySelectorAll('main > section')[0] as HTMLElement);
		await expect.poll(step).not.toBeNull();
		const raws = [
			...answer(/^Jour puis mois/)
				.element()
				.querySelectorAll('[data-testid="date-reading-line"]')
		].map((line) => line.textContent?.trim().slice(0, 10));
		expect(raws.length).toBeGreaterThan(1);
		expect(new Set(raws).size).toBe(raws.length);
	});

	/**
	 * #1206 / #1205: a pre-selection is never posted as the answer. One request has left when the
	 * step opens, the refused one, and it carried no order.
	 */
	it.each([
		[/^Jour puis mois/, 'day-first'],
		[/^Mois puis jour/, 'month-first']
	])('carries the press on: one tap on %s posts %s', async (name, order) => {
		await page.viewport(390, 844);
		const { section } = await mount(390);
		await chooseAndSubmit(section);
		await expect.poll(step).not.toBeNull();
		expect(requests()).toHaveLength(1);
		expect(postedOrder(0)).toBeNull();

		await userEvent.click(answer(name));

		await expect.poll(() => requests().length).toBe(2);
		expect(postedOrder(1)).toBe(order);
	});

	for (const width of [390, 1280]) {
		it(`Back answers nothing; Import then asks again without posting, at ${width}`, async () => {
			// SEPARATES: Back FROM a choice, and the unanswered press FROM a round trip.
			await page.viewport(width, 844);
			const { section } = await mount(width);
			await chooseAndSubmit(section);
			await expect.poll(step).not.toBeNull();

			await userEvent.click(back());
			expect(step()).toBeNull();
			expect(section.querySelector('input[name="dateOrder"]')).toBeNull();
			expect(document.body.textContent).not.toContain(m.import_error_ambiguous_date_order());
			await expect.poll(() => questionIn(section)?.contains(document.activeElement)).toBe(true);

			await userEvent.click(section.querySelector('button[type=submit]') as HTMLElement);
			await expect.poll(step).not.toBeNull();
			expect(requests()).toHaveLength(1);
		});
	}

	it('Escape leaves the step as Back does', async () => {
		await page.viewport(1280, 800);
		const { section } = await mount(1280);
		await chooseAndSubmit(section);
		await expect.poll(step).not.toBeNull();
		await userEvent.keyboard('{Escape}');
		expect(step()).toBeNull();
	});

	it('the row Back leaves opens the step again', async () => {
		await page.viewport(1280, 800);
		const { section } = await mount(1280);
		await chooseAndSubmit(section);
		await expect.poll(step).not.toBeNull();
		await userEvent.click(back());
		await userEvent.click(questionIn(section)!.querySelector('button') as HTMLElement);
		await expect.poll(step).not.toBeNull();
	});

	it('drops the question when another file is chosen, and never blames that file', async () => {
		await page.viewport(1280, 800);
		const { section } = await mount(1280);
		await chooseAndSubmit(section);
		await expect.poll(step).not.toBeNull();
		await userEvent.click(back());

		// The same name on purpose: a bank exporting `releve.csv` every month is the ordinary case.
		await userEvent.upload(
			section.querySelector('input[type=file]') as HTMLInputElement,
			file('releve.csv')
		);

		await expect.poll(() => questionIn(section)).toBeNull();
		expect(document.body.textContent).not.toContain(m.import_error_ambiguous_date_order());
	});
});

describe('what the page says beside the question', () => {
	const REFUSED = { ...FORM, importResult: REFUSED_SUMMARY };
	const mountRefused = async () => {
		await page.viewport(1280, 800);
		const rendered = await render(Page, { data: DATA, form: REFUSED as never });
		const section = rendered.container.querySelectorAll('main > section')[0] as HTMLElement;
		return { ...rendered, section };
	};

	it('draws no « could not be read » summary while the question stands', async () => {
		const { section } = await mountRefused();
		await chooseAndSubmit(section);
		await expect.poll(step).not.toBeNull();
		expect(section.textContent).not.toContain(m.import_summary_refused_heading());
		expect(section.textContent).not.toContain(m.import_error_ambiguous_date_order());
	});

	// A form posted before hydration, or a file changed while the first one travels: the page holds
	// no file to ask about, so it says why nothing was imported instead of staying silent.
	it('says why nothing was imported when it cannot ask', async () => {
		const { section } = await mountRefused();
		expect(section.textContent).toContain(m.import_error_ambiguous_date_order());
		expect(section.textContent).toContain(m.import_summary_refused_heading());
	});

	// The answer rides one request. When that request fails for another reason, the next one asks
	// again, and an answer still held by the page must not keep the step shut.
	it('opens again when the server asks again after an answer', async () => {
		const { section, rerender } = await mountRefused();
		await chooseAndSubmit(section);
		await expect.poll(step).not.toBeNull();
		await userEvent.click(answer(/^Mois puis jour/));
		await expect.poll(step).toBeNull();

		await rerender({ form: { error: 'Trop de tentatives' } as never });
		await expect.poll(() => section.textContent).toContain('Trop de tentatives');
		await rerender({ form: { ...REFUSED } as never });

		await expect.poll(step).not.toBeNull();
		expect(
			answer(/^Mois puis jour/)
				.element()
				.getAttribute('aria-current')
		).toBe('true');
	});
});
