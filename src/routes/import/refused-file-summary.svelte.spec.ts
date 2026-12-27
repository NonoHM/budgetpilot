import { describe, it, expect, beforeEach } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import '../layout.css';
import * as m from '$lib/paraglide/messages';
import { setCompletedImport, takeCompletedImport } from '$lib/import/completedImport.svelte';
import type { ImportSummaryResult } from '$lib/domain/importSummary';
import Page from './+page.svelte';
import type { PageData } from './$types';

/**
 * #1273, « how it looks »: a refused file's summary keeps red for its TITLE and sets what to do in
 * ink, as `AlertBanner` does since #1273. Separates « the explanation is ink on the surface » from
 * « rose-800 on rose-50 », the look before. Both mounts, read by index: the page renders its content
 * twice, and computed style answers for the hidden copy too.
 */
const SUMMARY = {
	fileName: 'releve.csv',
	profile: 'generic',
	totalRows: 0,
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
} as unknown as ImportSummaryResult;

const DATA = { user: null, correction: null } as unknown as PageData;

function roleColours() {
	const probe = document.createElement('div');
	probe.className = 'text-ink bg-surface';
	document.body.append(probe);
	const colours = {
		ink: getComputedStyle(probe).color,
		surface: getComputedStyle(probe).backgroundColor
	};
	probe.remove();
	return colours;
}

beforeEach(() => {
	takeCompletedImport();
});

describe.each([
	['desktop', 0],
	['390', 1]
])('a refused file summary, %s mount', (_name, mount) => {
	it('keeps red on the title and sets the explanation in ink on the surface', async () => {
		setCompletedImport({ importResult: SUMMARY, capReached: false, canRevisit: false } as never);
		await render(Page, { data: DATA, form: null });

		const titles = page.getByText(m.import_summary_refused_heading(), { exact: true });
		await expect.poll(() => titles.elements().length).toBe(2);
		const title = titles.elements()[mount] as HTMLElement;
		const description = page
			.getByText(m.import_summary_refused_description(), { exact: true })
			.elements()[mount] as HTMLElement;
		const { ink, surface } = roleColours();

		expect(getComputedStyle(description).color).toBe(ink);
		expect(getComputedStyle(title).color).not.toBe(ink);
		expect(getComputedStyle(title.parentElement!).backgroundColor).toBe(surface);
	});

	// Nothing was imported, so the list is what it was before. Separates « a way on after an import »
	// from « a primary action to an unchanged list ».
	it('offers the transactions only when the file was read', async () => {
		setCompletedImport({ importResult: SUMMARY, capReached: false, canRevisit: false } as never);
		const refused = await render(Page, { data: DATA, form: null });
		await expect
			.poll(() => refused.container.textContent)
			.toContain(m.import_summary_refused_heading());
		const link = (root: Element) =>
			root.querySelectorAll('main > section')[mount].querySelector('a[href="/transactions"]');
		expect(link(refused.container)).toBeNull();
		await refused.unmount();

		setCompletedImport({
			importResult: { ...SUMMARY, fileLevelRefusals: 0, totalRows: 2, importedRows: 2 },
			capReached: false,
			canRevisit: false
		} as never);
		const read = await render(Page, { data: DATA, form: null });
		await expect.poll(() => link(read.container)).not.toBeNull();
	});
});
