import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { logoFromFile } from '$lib/pdf/logoFile';
import { DEFAULT_PDF_STYLE, MAX_LOGO_BYTES, MAX_LOGO_PIXELS, type PdfStyle } from '$lib/pdf/style';
import { readDrawnFont } from '$lib/pdf/drawnFont';
import serif from '$lib/pdf/fonts/serif-text.ttf?url';
import PdfStyleEditor from './PdfStyleEditor.svelte';

const START = {
	start: DEFAULT_PDF_STYLE,
	startLogo: 'budgetpilot',
	chosen: null,
	ownLogo: null,
	back: { href: '/settings', label: 'Settings' }
};
const OK = '{"type":"success","status":204}';
const LOST = 'no answer';
const REFUSED = JSON.stringify({
	type: 'failure',
	status: 400,
	data: '[{"pdfStyleError":1},"Said by the server"]'
});

const realFetch = globalThis.fetch.bind(globalThis);
let posted: { action: string; style?: PdfStyle; logo?: File; font?: File }[];
let answers: string[];
let hold: Promise<void>;
beforeEach(() => {
	posted = [];
	answers = [];
	hold = Promise.resolve();
	vi.stubGlobal(
		'fetch',
		vi.fn(async (action: string, { body }: { body: FormData }) => {
			const { style, ...files } = Object.fromEntries(body) as Record<string, string & File>;
			posted.push({ action, ...files, ...(style && { style: JSON.parse(style) }) });
			await hold;
			if (answers[0] === LOST) throw new TypeError(answers.shift());
			return new Response(answers.shift() ?? OK);
		})
	);
});
afterEach(() => vi.unstubAllGlobals());

const radio = (name: string) => page.getByRole('radio', { name });
const heading = (block: string) => page.getByRole('button', { name: new RegExp(`^${block} `) });
const unfold = async (block: string) => {
	const button = heading(block);
	if (button.element().getAttribute('aria-expanded') === 'false') await button.click();
};
const BLOCKS: Record<string, string> = {
	Violet: 'Couleur',
	'Bleu ciel': 'Couleur',
	Importé: 'Logo',
	Classique: 'Police',
	Importée: 'Police'
};
/** On the input itself, which is hidden behind its tile: the walk presses the tiles. */
const choose = async (name: string) => {
	await unfold(BLOCKS[name]);
	await expect.element(radio(name).first()).toBeInTheDocument();
	(radio(name).first().element() as HTMLInputElement).click();
};
const drawn = (color: string) => document.querySelectorAll(`[role=img] [fill="${color}"]`).length;

describe('PdfStyleEditor', () => {
	it('shows a choice on the page at once, and saves the whole look', async () => {
		render(PdfStyleEditor, START);
		expect(drawn('#8b5cf6')).toBe(0);
		await choose('Violet');
		expect(drawn('#8b5cf6')).toBeGreaterThan(0);
		await vi.waitFor(() =>
			expect(posted).toEqual([
				{ action: '?/save', style: { ...DEFAULT_PDF_STYLE, accent: '#8b5cf6' } }
			])
		);
		await expect.element(page.getByRole('status')).toHaveTextContent('Enregistré');
	});

	it('sends what was chosen during a save once, after it', async () => {
		let release = () => {};
		hold = new Promise((done) => (release = done));
		render(PdfStyleEditor, START);
		await choose('Violet');
		await vi.waitFor(() => expect(posted).toHaveLength(1));
		await choose('Classique');
		await unfold('Contenu');
		await page.getByRole('switch', { name: 'Totaux' }).click();
		expect(posted).toHaveLength(1);
		release();
		await vi.waitFor(() => expect(posted).toHaveLength(2));
		expect(posted[1].style).toMatchObject({
			totals: false,
			titleFace: 'serif',
			accent: '#8b5cf6'
		});
	});

	it('goes back to what is stored when a change is refused, and says why', async () => {
		render(PdfStyleEditor, START);
		answers = [OK, REFUSED];
		await choose('Violet');
		await vi.waitFor(() => expect(posted).toHaveLength(1));
		await choose('Classique');
		await expect.element(page.getByRole('alert')).toHaveTextContent('Said by the server');
		await expect.element(radio('BudgetPilot').first()).toBeChecked();
		await expect.element(heading('Couleur')).toHaveAccessibleName('Couleur Violet');
	});

	it('asks for the picture before it saves a logo of one’s own, then sends a PNG', async () => {
		render(PdfStyleEditor, START);
		await choose('Importé');
		const zone = page.getByLabelText(/Choisir une image/);
		await expect.element(zone).toBeInTheDocument();
		expect(posted).toEqual([]);
		const svg =
			'<svg xmlns="http://www.w3.org/2000/svg" width="30" height="10"><rect width="9" height="9"/></svg>';
		await userEvent.upload(zone, new File([svg], 'logo.svg', { type: 'image/svg+xml' }));
		// The picture is decoded and drawn again first, which takes over a second on a busy machine.
		await vi.waitFor(() => expect(posted.map(({ action }) => action)).toEqual(['?/save']), 10_000);
		expect(posted[0].style!.logo).toBe('own');
		const sent = new Uint8Array(await posted[0].logo!.arrayBuffer());
		expect([...sent.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
		await expect.element(page.getByRole('button', { name: 'Changer de logo' })).toBeVisible();
	});

	it('goes back to the start, and offers it only when something was changed', async () => {
		render(PdfStyleEditor, START);
		const back = page.getByRole('button', { name: 'Revenir au style de départ' });
		await expect.element(back).not.toBeInTheDocument();
		await choose('Violet');
		await back.click();
		await expect.element(radio('Citron vert')).toBeChecked();
		await expect.element(heading('Couleur')).toHaveAccessibleName('Couleur Citron vert');
		await vi.waitFor(() => expect(posted.at(-1)!.action).toBe('?/reset'));
	});

	/** The first write waits until the returned function is called. */
	const heldFirst = () => {
		let release = () => {};
		hold = new Promise((done) => (release = done));
		return () => release();
	};

	it('says so when a choice made during a refused save goes with it, and sends nothing after', async () => {
		const release = heldFirst();
		answers = [REFUSED, OK];
		render(PdfStyleEditor, START);
		await choose('Violet');
		await vi.waitFor(() => expect(posted).toHaveLength(1));
		await choose('Classique');
		release();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Said by the server');
		await expect.element(heading('Couleur')).toHaveAccessibleName('Couleur Citron vert');
		await expect.element(radio('BudgetPilot').first()).toBeChecked();
		// A row equal to the start would stop following the administrator's.
		expect(posted).toHaveLength(1);
		await expect.element(page.getByRole('status')).toHaveTextContent('');
	});

	it('sends last what was chosen last, after a reset too', async () => {
		const release = heldFirst();
		render(PdfStyleEditor, START);
		await choose('Violet');
		await vi.waitFor(() => expect(posted).toHaveLength(1));
		await choose('Classique');
		await page.getByRole('button', { name: 'Revenir au style de départ' }).click();
		await choose('Bleu ciel');
		release();
		await vi.waitFor(() =>
			expect(posted.map(({ action }) => action)).toEqual(['?/save', '?/save', '?/reset', '?/save'])
		);
		// Each write carries what the screen showed when it was asked for.
		expect(posted[1].style).toMatchObject({ titleFace: 'serif', accent: '#8b5cf6' });
		expect(posted[3].style).toMatchObject({ titleFace: 'budgetpilot', accent: '#38bdf8' });
	});

	it('draws and stores no logo of one’s own until there is a picture', async () => {
		render(PdfStyleEditor, { ...START, chosen: { ...DEFAULT_PDF_STYLE, logo: 'none' } });
		const logos = () => document.querySelectorAll('[role=img] image').length;
		expect(logos()).toBe(0);
		await choose('Importé');
		await expect.element(page.getByLabelText(/Choisir une image/)).toBeInTheDocument();
		expect(logos()).toBe(0);
		await choose('Classique');
		await vi.waitFor(() => expect(posted).toHaveLength(1));
		expect(posted[0].style!.logo).toBe('none');
	});

	it('writes nothing for the choice already in force', async () => {
		render(PdfStyleEditor, START);
		await choose('Importé');
		(page.getByRole('radio', { name: 'BudgetPilot' }).last().element() as HTMLInputElement).click();
		await expect.element(page.getByLabelText(/Choisir une image/)).not.toBeInTheDocument();
		expect(posted).toEqual([]);
	});

	it('changes nothing while it is closed, and says why', async () => {
		render(PdfStyleEditor, { ...START, chosen: DEFAULT_PDF_STYLE, closed: 'Managed in .env' });
		await expect.element(page.getByText('Managed in .env')).toBeVisible();
		await expect.element(radio('Classique').first()).toBeDisabled();
		await expect
			.element(page.getByRole('button', { name: 'Revenir au style de départ' }))
			.not.toBeInTheDocument();
	});

	it('saves a title when its field is left, cleaned, and shows it as it is typed', async () => {
		render(PdfStyleEditor, START);
		await unfold('Textes');
		const title = page.getByLabelText('Titre');
		await title.fill('  Compte   joint ');
		await expect.element(page.getByText('Compte joint').first()).toBeInTheDocument();
		expect(posted).toEqual([]);
		await userEvent.tab();
		await vi.waitFor(() =>
			expect(posted.map(({ style }) => style!.title)).toEqual(['Compte joint'])
		);
		await expect.element(title).toHaveValue('Compte joint');
	});

	it('keeps a text still being typed when another change is refused', async () => {
		const release = heldFirst();
		answers = [REFUSED];
		render(PdfStyleEditor, START);
		await choose('Violet');
		await unfold('Textes');
		await page.getByLabelText('Titre').fill('Compte joint');
		release();
		await expect.element(page.getByRole('alert')).toBeVisible();
		await expect.element(page.getByLabelText('Titre')).toHaveValue('Compte joint');
	});

	it('asks for the file of a font, then sends its drawings and draws with it', async () => {
		render(PdfStyleEditor, START);
		await choose('Importée');
		const zone = page.getByLabelText(/Choisir une police/);
		await expect.element(zone).toBeInTheDocument();
		expect(posted).toEqual([]);
		await userEvent.upload(zone, new File(['no'], 'x.ttf'));
		await expect.element(page.getByRole('alert')).toBeVisible();
		expect(posted).toEqual([]);

		const file = new File([await realFetch(serif).then((one) => one.blob())], 'serif.ttf');
		await userEvent.upload(page.getByLabelText(/Choisir une police/), file);
		await vi.waitFor(() => expect(posted).toHaveLength(1), 10_000);
		expect(posted[0].style).toMatchObject({ titleFace: 'own', face: 'budgetpilot' });
		// Not the file that was picked: what the server reads is our own format.
		const sent = new Uint8Array(await posted[0].font!.arrayBuffer());
		expect(readDrawnFont(sent)).not.toBeNull();
		await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Changer de police' })).toBeVisible();
	});

	it('sends its files again after an answer was lost, since the server may hold others', async () => {
		const ownLogo = `data:image/png;base64,${btoa('kept')}`;
		render(PdfStyleEditor, {
			...START,
			chosen: { ...DEFAULT_PDF_STYLE, logo: 'own' },
			ownLogo,
			ownFont: btoa('drawings')
		});
		answers = [LOST];
		await choose('Violet');
		await expect.element(page.getByRole('alert')).toBeVisible();
		await choose('Bleu ciel');
		await vi.waitFor(() => expect(posted).toHaveLength(2));
		expect(await posted[1].logo!.text()).toBe('kept');
		expect(await posted[1].font!.text()).toBe('drawings');
		await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
		await choose('Violet');
		await vi.waitFor(() => expect(posted).toHaveLength(3));
		expect(Object.keys(posted[2])).toEqual(['action', 'style']);
	});

	it('shows a title as the file writes it, with a stand-in for what the font lacks', async () => {
		render(PdfStyleEditor, { ...START, chosen: { ...DEFAULT_PDF_STYLE, title: 'Foyer 家計' } });
		const title = document.querySelector('[role=img] foreignObject')!;
		expect(title.textContent).toBe('Foyer ?');
	});

	it('leaves the heading pressed where it was when the block above it folds', async () => {
		await page.viewport(390, 600);
		render(PdfStyleEditor, START);
		const row = heading('Couleur').element();
		scrollBy(0, row.getBoundingClientRect().top - 350);
		const before = row.getBoundingClientRect().top;
		(row as HTMLElement).click();
		await expect.element(radio('Violet')).toBeInTheDocument();
		// The page can only be too short to follow, which leaves the heading lower.
		expect(row.getBoundingClientRect().top).toBeGreaterThanOrEqual(before - 1);
	});
});

describe('logoFromFile', () => {
	it('brings a large picture within what the server takes', async () => {
		const canvas = document.createElement('canvas');
		[canvas.width, canvas.height] = [2400, 1200];
		const context = canvas.getContext('2d')!;
		// Noise does not compress: the pixels fit long before the bytes do.
		const noise = context.createImageData(2400, 1200);
		for (let at = 0; at < noise.data.length; at++) noise.data[at] = (at * 7919) % 251;
		context.putImageData(noise, 0, 0);
		const photo = await new Promise<Blob>((done) => canvas.toBlob((one) => done(one!)));
		const png = (await logoFromFile(new File([photo], 'photo.png')))!;
		const { width, height } = await createImageBitmap(png);
		expect([png.size <= MAX_LOGO_BYTES, width <= MAX_LOGO_PIXELS.width]).toEqual([true, true]);
		expect(width / height).toBeCloseTo(2, 1);
	});

	it('gives nothing for a file that is not a picture', async () => {
		expect(await logoFromFile(new File(['no'], 'logo.png', { type: 'image/png' }))).toBeNull();
	});
});
