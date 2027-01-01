import { page, userEvent } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../layout.css';
import * as m from '$lib/paraglide/messages';
import { COUNTED_ROWS, pageOf } from '$lib/domain/paging';
import { formatCents } from '$lib/domain/budget';
import { formatShortDate } from '$lib/domain/dateFormat';
import Settings from './+page.svelte';
import Tags from './tags/+page.svelte';
import Accounts from './accounts/+page.svelte';
import Columns from './remembered-columns/+page.svelte';
import Remembered from './remembered-accounts/+page.svelte';

// A date of the current year is written without its year, so the year is pinned.
beforeAll(
	() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-08-20T12:00:00.000Z') })
);
afterAll(() => void vi.useRealTimers());

const at = vi.hoisted(() => ({ url: new URL('http://localhost/settings'), form: null }));
const navigation = vi.hoisted(() => ({ goto: vi.fn(async () => {}) }));
vi.mock('$app/state', () => ({ page: at }));
vi.mock('$app/navigation', async () => ({
	...(await import('$lib/testing/navigationStub')),
	goto: navigation.goto
}));

/** The four lists of the settings (#1909): one line each on « Data », a page of rows elsewhere. */

type Pages = typeof Tags | typeof Accounts | typeof Columns | typeof Remembered | typeof Settings;
/** Tests run in `fr`, see `vitest.client.setup.ts`. */
async function show(component: Pages, address: string, data: unknown, form: unknown = null) {
	at.url = new URL(address, 'http://localhost');
	return render(component as typeof Tags, { params: {}, data, form } as never);
}
const phone = () => page.viewport(390, 844);
const desktop = () => page.viewport(1280, 900);
const formOf = (action: string) =>
	document.querySelector(`form[action="${action}"]`) as HTMLFormElement;
const sentBy = (action: string) => Object.fromEntries(new FormData(formOf(action)));
/** What a click submits, without the network: the fields as they are at that moment. */
function submissions(run: () => Promise<unknown>) {
	const sent: { action: string; fields: Record<string, FormDataEntryValue> }[] = [];
	const spy = vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(function (
		this: HTMLFormElement
	) {
		sent.push({
			action: this.getAttribute('action')!,
			fields: Object.fromEntries(new FormData(this))
		});
	});
	return run()
		.then(() => sent)
		.finally(() => spy.mockRestore());
}

beforeEach(desktop);

describe('the « Data » tab', () => {
	const data = (lists: unknown) => ({
		view: 'data',
		account: { email: 'demo@example.com', role: 'ADMIN' },
		mfa: { status: 'disabled' },
		access: { confirmed: false, methods: ['password'] },
		security: { authMode: 'locale', runtime: 'local', latestSessionCreatedAt: null },
		sessions: [],
		securityActivity: [],
		securityActivityRetentionDays: 180,
		exportAccounts: [],
		todayIso: '2026-12-28',
		missingReceipts: { sizes: [], transactionIds: [] },
		lists
	});

	it('says that the backup is on its way', async () => {
		await show(
			Settings,
			'/settings?view=data',
			data({ tags: 0, accounts: 0, columnMappings: 0, rememberedAccounts: 0 })
		);
		const form = document.querySelector<HTMLFormElement>('form[action="/settings/export"]')!;
		form.addEventListener('submit', (event) => event.preventDefault());
		expect(page.getByText(m.settings_backup_started()).elements()).toHaveLength(0);
		await userEvent.click(form.querySelector('button')!);
		await expect.element(page.getByText(m.settings_backup_started())).toBeVisible();
	});

	it('has one line per list, its count, and the page it opens', async () => {
		await show(
			Settings,
			'/settings?view=data',
			data({ tags: COUNTED_ROWS + 1, accounts: 30, columnMappings: 1, rememberedAccounts: 0 })
		);
		// The ids are what an old bookmark (`/settings?view=data#comptes`) still lands on.
		const lines = ['tags', 'comptes', 'column-mappings', 'remembered-accounts'].map((id) => {
			const link = document.querySelector(`li#${id} a`)!;
			return [link.getAttribute('href'), link.textContent!.replace(/\s+/g, ' ').trim()];
		});
		const many = new Intl.NumberFormat('fr').format(COUNTED_ROWS).replace(/\s/g, ' ');
		expect(lines).toEqual([
			['/settings/tags', `${m.tags_settings_heading()} ${many}+`],
			['/settings/accounts', `${m.accounts_settings_heading()} 30`],
			['/settings/remembered-columns', `${m.settings_mappings_heading()} 1`],
			['/settings/remembered-accounts', `${m.settings_remembered_accounts_heading()} 0`]
		]);
	});
});

describe('/settings/tags', () => {
	const TAGS = [
		{ id: 'tag-000001', name: 'Voyage', colorToken: 'ochre', transactionCount: 3 },
		{ id: 'tag-000002', name: 'Vide', colorToken: 'clay', transactionCount: 0 }
	];
	const data = (tags = TAGS) => ({ tags, paging: pageOf(tags.length, null) });
	const EDIT = '?&/editTag';

	it.each([
		['the row, on a computer', desktop, () => page.getByRole('button', { name: 'Voyage' }).first()],
		['the card, on a phone', phone, () => page.getByRole('button', { name: /Voyage/ }).first()]
	])('edits the name and the colour from %s, in one dialog', async (_, size, opener) => {
		await size();
		await show(Tags, '/settings/tags', data());
		// The colours are nowhere on the list: two hundred tags had nine swatches each.
		expect(page.getByRole('radio').elements()).toHaveLength(0);
		await opener().click();
		await expect.element(page.getByRole('radio', { name: 'Ochre' })).toBeChecked();
		await page.getByRole('textbox', { name: m.categories_name_label() }).fill('Portugal');
		await page.getByRole('radio', { name: 'Lagoon' }).click();
		expect(sentBy(EDIT)).toEqual({ id: 'tag-000001', newName: 'Portugal', colorToken: 'lagoon' });
	});

	it('shows a refusal in the dialog, beside what was typed', async () => {
		await show(Tags, '/settings/tags', data());
		await page.getByRole('button', { name: 'Voyage' }).first().click();
		await page.getByRole('textbox', { name: m.categories_name_label() }).fill('Vide');
		const fetched = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
			new Response(
				JSON.stringify({
					type: 'failure',
					status: 400,
					data: JSON.stringify([{ tagsError: 1, field: 2 }, m.tags_error_duplicate(), 'newName'])
				}),
				{ status: 400, headers: { 'content-type': 'application/json' } }
			)
		);
		try {
			await page.getByRole('button', { name: m.common_save() }).click();
			await expect
				.element(page.getByRole('dialog').getByText(m.tags_error_duplicate()))
				.toBeVisible();
			await expect.element(page.getByRole('textbox', { name: m.categories_name_label() })).toHaveValue('Vide'); // prettier-ignore
		} finally {
			fetched.mockRestore();
		}
	});

	// A saved form is reset after its dialog closed: the fields then had nothing left to write to.
	it('closes on a save without an error behind it', async () => {
		await show(Tags, '/settings/tags', data());
		await page.getByRole('button', { name: 'Voyage' }).first().click();
		await expect.element(page.getByRole('radio', { name: 'Ochre' })).toBeChecked();
		const errors: string[] = [];
		const heard = (event: ErrorEvent) => {
			errors.push(event.message);
			event.preventDefault();
		};
		addEventListener('error', heard);
		const form = formOf(EDIT);
		(page.getByRole('button', { name: m.common_cancel() }).element() as HTMLElement).click();
		form.reset();
		await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
		await new Promise((done) => setTimeout(done, 50));
		removeEventListener('error', heard);
		expect(errors).toEqual([]);
	});

	it('says what a deletion takes, before it', async () => {
		await show(Tags, '/settings/tags', data());
		const remove = (name: string) =>
			page.getByRole('button', {
				name: m.common_action_named({ action: m.common_delete(), name })
			});
		await remove('Voyage').click();
		await expect
			.element(page.getByRole('dialog').getByText(m.tags_tx_count_many({ count: 3 })))
			.toBeVisible();
		expect(sentBy('?&/deleteTag')).toEqual({ id: 'tag-000001' });
	});

	it('says once, behind the icon, that a tag no transaction carries goes by itself', async () => {
		await show(Tags, '/settings/tags', data([]));
		await expect.element(page.getByText(m.tags_settings_empty())).toBeVisible();
		await page.getByRole('button', { name: /.*/ }).first().click();
		await expect.element(page.getByText(m.tags_settings_info()).first()).toBeInTheDocument();
	});
});

describe('/settings/accounts', () => {
	const GENERIC = {
		id: 'acc-csv',
		displayName: m.accounts_generic_bucket(),
		generic: true,
		discriminant: null,
		transactionCount: 12,
		archived: false,
		netWorthAccountId: null,
		netWorthAccountName: null,
		currency: 'EUR',
		exponent: 2,
		lastStatement: null
	};
	const BP = {
		...GENERIC,
		id: 'acc-bp',
		displayName: 'BP ···4417',
		generic: false,
		discriminant: '4417',
		transactionCount: 128,
		netWorthAccountId: 'nwa-1',
		netWorthAccountName: 'Compte courant',
		lastStatement: { date: '2026-01-31', balanceCents: 80_000, differenceCents: 2_500 }
	};
	const data = (accounts: unknown[] = [GENERIC, BP], rest = {}) => ({
		accounts,
		paging: pageOf(accounts.length, null),
		invitation: true,
		nameMaxLength: 77,
		linkableNetWorthAccounts: [
			{ id: 'nwa-1', name: 'Compte courant' },
			{ id: 'nwa-2', name: 'Livret A' }
		],
		...rest
	});
	const choose = async (name: string, item: string) => {
		await page.getByRole('button', { name: m.common_actions_for({ name }) }).click();
		await page.getByRole('menuitem', { name: item, exact: true }).click();
	};
	const nameField = () => page.getByRole('textbox', { name: m.import_account_create_field() });

	it.each([
		['computer', desktop, 'tbody tr'],
		['phone', phone, 'main ul > li']
	])(
		'leads each account to its page, and says which no longer adds up, on a %s',
		async (_, size, selector) => {
			await size();
			await show(Accounts, '/settings/accounts', data());
			const rows = [...document.querySelectorAll(selector)];
			expect(rows.map((row) => row.querySelector('a')?.getAttribute('href'))).toEqual([
				'/settings/accounts/acc-csv',
				'/settings/accounts/acc-bp'
			]);
			const said = (text: string) => rows.map((row) => row.textContent!.includes(text));
			expect(said(m.accounts_tx_count_many({ count: 12 }))).toEqual([true, false]);
			expect(said(m.import_account_option_detail_many({ fragment: '4417', count: 128 }))).toEqual([false, true]); // prettier-ignore
			expect(said(formatShortDate('2026-01-31', 'fr'))).toEqual([false, true]);
			expect(said(m.statement_row_off({ amount: formatCents(2_500) }))).toEqual([false, true]);
		}
	);

	it('does not let an unknown difference read as none', async () => {
		const row = { ...BP, lastStatement: { ...BP.lastStatement, differenceCents: null } };
		await show(Accounts, '/settings/accounts', data([row]));
		await expect
			.element(page.getByRole('table').getByText(m.statement_row_unknown()))
			.toBeVisible();
	});

	it('invites to rename only while an account carries the name an import gave it', async () => {
		const shown = await show(Accounts, '/settings/accounts', data());
		await expect.element(page.getByText(m.accounts_invitation())).toBeVisible();
		shown.unmount();
		await show(Accounts, '/settings/accounts', data([BP], { invitation: false }));
		expect(page.getByText(m.accounts_invitation()).elements()).toHaveLength(0);
	});

	it('renames from the name shown, and from nothing when a machine gave it', async () => {
		await show(Accounts, '/settings/accounts', data());
		await choose(BP.displayName, m.accounts_rename());
		await expect.element(nameField()).toHaveValue('BP ···4417');
		// The bound is the server's own constant, not a number typed twice.
		await expect.element(nameField()).toHaveAttribute('maxlength', '77');
		await userEvent.keyboard('{Escape}');
		await choose(GENERIC.displayName, m.accounts_rename());
		await expect.element(nameField()).toHaveValue('');
	});

	it('links an account to one of the net worth, with the choice just made', async () => {
		await show(Accounts, '/settings/accounts', data());
		await choose(GENERIC.displayName, m.accounts_net_worth_label());
		await page.getByRole('combobox', { name: m.accounts_net_worth_aria({ name: GENERIC.displayName }) }).click(); // prettier-ignore
		await page.getByRole('option', { name: 'Livret A' }).click();
		expect(sentBy('?&/linkAccountNetWorth')).toEqual({
			id: 'acc-csv',
			netWorthAccountId: 'nwa-2'
		});
	});

	it('offers no link when there is nothing to link to', async () => {
		await show(Accounts, '/settings/accounts', data([GENERIC], { linkableNetWorthAccounts: [] }));
		await page
			.getByRole('button', { name: m.common_actions_for({ name: GENERIC.displayName }) })
			.click();
		await expect.element(page.getByRole('menuitem', { name: m.accounts_rename() })).toBeVisible();
		expect(
			page.getByRole('menuitem', { name: m.accounts_net_worth_label() }).elements()
		).toHaveLength(0);
	});

	it('archives after a confirmation, and takes back at once', async () => {
		await show(Accounts, '/settings/accounts', data([BP, { ...GENERIC, archived: true }]));
		await expect.element(page.getByRole('table').getByText(m.accounts_archived())).toBeVisible();
		await choose(BP.displayName, m.accounts_archive());
		await expect.element(page.getByText(m.accounts_archive_confirm_body())).toBeVisible();
		expect(sentBy('?&/archiveAccount')).toEqual({ id: 'acc-bp' });
		await userEvent.keyboard('{Escape}');
		// Read as it leaves: the id has to be in the form before it is sent.
		const sent = await submissions(async () => {
			await choose(GENERIC.displayName, m.accounts_unarchive());
			await vi.waitFor(() =>
				expect(HTMLFormElement.prototype.requestSubmit).toHaveBeenCalledOnce()
			);
		});
		expect(sent).toEqual([
			{ action: '?&/archiveAccount', fields: { id: 'acc-csv', archived: 'false' } }
		]);
	});

	it('says why an account was not taken back: no dialog is open to say it', async () => {
		await show(Accounts, '/settings/accounts', data(), {
			accountsError: m.accounts_error_not_found(),
			field: null
		});
		await expect.element(page.getByText(m.accounts_error_not_found())).toBeVisible();
	});
});

describe('/settings/remembered-columns', () => {
	const NAMED = {
		id: 'map-000001',
		matchBy: 'name',
		columns: { date: 'date operation', label: 'libelle', amount: 'montant' },
		indices: {},
		columnCount: 4,
		useCount: 3,
		lastUsedAt: null,
		createdAt: new Date('2026-08-15T12:00:00.000Z'),
		importBatchCount: 2
	};
	const RANKED = {
		...NAMED,
		id: 'map-000002',
		matchBy: 'position',
		columns: {},
		indices: { date: 0, amount: 2 }
	};
	const COLUMNS = 'date operation, libelle, montant';
	const data = (columnMappings: unknown[] = [NAMED, RANKED]) => ({
		columnMappings,
		paging: pageOf(columnMappings.length, null),
		cap: 50
	});

	it('says how many of how many, and of a search only what it found', async () => {
		const all = await show(Columns, '/settings/remembered-columns', data());
		await expect
			.element(page.getByText(m.settings_mappings_count({ count: 2, max: 50 })))
			.toBeVisible();
		all.unmount();
		await show(Columns, '/settings/remembered-columns?q=date', data());
		await expect
			.element(page.getByText(m.settings_mappings_found_many({ count: 2 })))
			.toBeVisible();
		expect(document.body.textContent).not.toContain('sur 50');
	});

	it('names each column, or gives its rank when the statement had no headers', async () => {
		await show(Columns, '/settings/remembered-columns', data());
		const rows = [...document.querySelectorAll('main ul.divide-y > li')].map((row) =>
			row.textContent!.replace(/\s+/g, ' ')
		);
		expect(rows[0]).toContain('libelle');
		expect(rows[0]).not.toContain(m.settings_mappings_by_position());
		expect(rows[1]).toContain(m.settings_mappings_by_position());
		expect(rows[1]).toContain(m.settings_mappings_column_position({ index: 3 }));
	});

	it('forgets one, saying which past imports lose their link', async () => {
		await show(Columns, '/settings/remembered-columns', data());
		await page
			.getByRole('button', { name: m.settings_mappings_forget_aria({ name: COLUMNS }) })
			.click();
		// Which one: the rows look alike, and the dialog covers them.
		await expect.element(page.getByRole('dialog').getByText(COLUMNS)).toBeVisible();
		await expect
			.element(page.getByText(m.settings_mappings_confirm_batches({ count: 2 })))
			.toBeVisible();
		expect(sentBy('?&/deleteColumnMapping')).toEqual({ id: 'map-000001' });
	});
});

describe('/settings/remembered-accounts', () => {
	const ROW = {
		id: 'ra-000001',
		fragment: '0185',
		accountName: 'Compte joint',
		useCount: 3,
		rememberedAt: new Date('2026-08-15T12:00:00.000Z')
	};
	const data = (rememberedAccounts: unknown[]) => ({
		rememberedAccounts,
		paging: pageOf(rememberedAccounts.length, null)
	});

	it('reads « ···0185, Compte joint », when it was remembered and how often it served', async () => {
		await show(
			Remembered,
			'/settings/remembered-accounts',
			data([ROW, { ...ROW, id: 'ra-000002', fragment: '0186', useCount: 1 }])
		);
		const [first, second] = document.querySelectorAll('main ul > li');
		const [line, meta] = first.querySelectorAll('p');
		expect(line.textContent?.replace(/\s+/g, ' ').trim()).toBe('···0185 Compte joint');
		expect(meta.textContent?.trim()).toBe(
			`${m.settings_remembered_accounts_remembered_on({ date: '15 août' })} · ${m.settings_remembered_accounts_used({ count: 3 })}`
		);
		expect(second.textContent).toContain(m.settings_remembered_accounts_used_one({ count: 1 }));
	});

	it('forgets the one its button names, after a confirmation, and stays on its page', async () => {
		await show(Remembered, '/settings/remembered-accounts?q=joint&page=2', data([ROW]));
		await page
			.getByRole('button', {
				name: m.settings_remembered_accounts_forget_aria({ fragment: '0185' })
			})
			.click();
		await expect
			.element(page.getByText(m.settings_remembered_accounts_confirm_body()))
			.toBeVisible();
		await expect
			.element(page.getByRole('dialog').getByRole('heading'))
			.toHaveTextContent(m.settings_remembered_accounts_confirm_title({ fragment: '0185' }));
		expect(sentBy('?q=joint&page=2&/forgetRememberedAccount')).toEqual({ id: 'ra-000001' });
	});

	it('says how one gets here when there is none', async () => {
		await show(Remembered, '/settings/remembered-accounts', data([]));
		await expect.element(page.getByText(m.settings_remembered_accounts_empty())).toBeVisible();
	});
});
