import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as m from '$lib/paraglide/messages';

vi.hoisted(() => {
	// The log pseudonyms derive their keys from it.
	process.env.RATE_LIMIT_HASH_SECRET ??= 'a1'.repeat(32);
});

/**
 * WHAT THE FOUR LISTS OF THE SETTINGS ANSWER TO A SUBMISSION, AND WHAT THEY LOG (#1909).
 *
 * The services answer what a test tells them: whose row an id is, is asserted on a real engine
 * (`lists.db-smoke.ts`, `tags.db-smoke.ts`, `store.db-smoke.ts`, `rememberedAccounts.db-smoke.ts`).
 * Here, that each route hands over the CALLER's id, and that each outcome gets its own answer.
 */
const tags = vi.hoisted(() => ({ tagsPage: vi.fn(), editTag: vi.fn(), deleteTag: vi.fn() }));
const mappings = vi.hoisted(() => ({
	columnMappingsPage: vi.fn(),
	resolveColumnMappingsPerUser: vi.fn(() => 50),
	deleteColumnMapping: vi.fn()
}));
const memory = vi.hoisted(() => ({
	rememberedAccountsPage: vi.fn(),
	forgetRememberedAccount: vi.fn()
}));
const logWriter = vi.hoisted(() => ({ log: vi.fn() }));
/** The rename runs the real account service on a table scoped by its rows' own member. */
const db = vi.hoisted(() => {
	const rows = [
		{ id: 'acc-owned-0000001', userId: 'user-a' },
		{ id: 'acc-foreign-000001', userId: 'user-b' }
	];
	const client = {
		user: { updateMany: async () => ({ count: 1 }) },
		account: {
			findMany: async ({ where }: { where: { userId: string } }) =>
				rows.filter(({ userId }) => userId === where.userId),
			updateMany: async ({ where }: { where: Record<string, unknown> }) => {
				const keys = Object.keys(where).sort().join(',');
				if (keys !== 'id,userId') throw new Error(`account fake: unsupported where ${keys}`);
				const count = rows.filter((row) => row.id === where.id && row.userId === where.userId);
				return { count: count.length };
			}
		}
	};
	return {
		prisma: { ...client, $transaction: (run: (tx: typeof client) => unknown) => run(client) }
	};
});

vi.mock('$lib/server/db', () => db);
vi.mock('$lib/server/tags/service', () => tags);
vi.mock('$lib/server/import/mapping/store', () => mappings);
vi.mock('$lib/server/import/accountMemory', () => memory);
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: logWriter.log
}));

const { logUserPseudonym } = await import('$lib/server/logging/pseudonym');
const actions = {
	...(await import('./tags/+page.server')).actions,
	...(await import('./accounts/+page.server')).actions,
	...(await import('./remembered-columns/+page.server')).actions,
	...(await import('./remembered-accounts/+page.server')).actions
};

async function run(name: string, input: Record<string, string>) {
	const body = new FormData();
	for (const [key, value] of Object.entries(input)) body.set(key, value);
	const action = actions[name] as unknown as (event: unknown) => Promise<unknown>;
	return (await action({
		locals: { user: { id: 'user-a', email: 'a@example.test', role: 'USER' } },
		request: new Request('http://localhost/settings', { method: 'POST', body })
	})) as { status?: number; data?: unknown };
}

type Line = { event: string; attributes: Record<string, unknown> };
/** The lines written under this wire name, as literals. */
const lines = (event: string) =>
	logWriter.log.mock.calls
		.map(([line]) => line as unknown as Line)
		.filter((line) => line.event === event);
const refused = (reference: string) => ({
	event: 'authz_fail',
	attributes: {
		'budgetpilot.user.pseudonym': logUserPseudonym('user-a'),
		'budgetpilot.authz.reason': 'not_found_or_not_owned',
		'budgetpilot.authz.reference': reference
	}
});
const deleted = (operation: string, scope: string) => ({
	event: 'sensitive_delete',
	attributes: {
		'budgetpilot.user.pseudonym': logUserPseudonym('user-a'),
		'budgetpilot.data.operation': operation,
		'budgetpilot.data.scope': scope
	}
});

beforeEach(() => {
	vi.clearAllMocks();
});

describe('editTag', () => {
	const EDIT = { id: 'tag-000001', newName: 'Portugal 2026', colorToken: 'azure' };

	it('saves the name and the colour together, for the caller', async () => {
		tags.editTag.mockResolvedValue('ok');
		expect(await run('editTag', { ...EDIT, userId: 'user-b' })).toEqual({
			tagsSuccess: m.tags_success_edited()
		});
		expect(tags.editTag).toHaveBeenCalledWith('user-a', 'tag-000001', {
			name: 'Portugal 2026',
			colorToken: 'azure'
		});
	});

	// `invalid-color` cannot come from the page, which offers the palette alone. The page is not the
	// enforcement, the closed set of the service is.
	it.each([
		['duplicate', 400, m.tags_error_duplicate, 'newName'],
		['empty-name', 400, m.tags_error_invalid_name, 'newName'],
		['invalid-color', 400, m.tags_error_invalid_color, 'colorToken'],
		['not-found', 404, m.tags_error_not_found, null]
	])('answers « %s » with its sentence, beside its field', async (outcome, status, text, field) => {
		tags.editTag.mockResolvedValue(outcome);
		expect(await run('editTag', EDIT)).toMatchObject({
			status,
			data: { tagsError: text(), field }
		});
	});
});

describe.each([
	{
		action: 'deleteTag',
		service: tags.deleteTag,
		done: 'ok',
		success: { tagsSuccess: m.tags_success_deleted() },
		error: { tagsError: m.tags_error_not_found(), field: null },
		emptyId: 400,
		reference: 'tag',
		line: ['delete_tag', 'tag']
	},
	{
		action: 'deleteColumnMapping',
		service: mappings.deleteColumnMapping,
		done: 'deleted',
		success: { columnMappingSuccess: m.settings_mappings_success_deleted() },
		error: { columnMappingError: m.settings_mappings_error_not_found(), field: null },
		emptyId: 400,
		reference: 'column_mapping',
		line: ['delete_column_mapping', 'column_mapping']
	},
	{
		action: 'forgetRememberedAccount',
		service: memory.forgetRememberedAccount,
		done: 'forgotten',
		success: { rememberedAccountSuccess: m.settings_remembered_accounts_success_forgotten() },
		error: {
			rememberedAccountError: m.settings_remembered_accounts_error_not_found(),
			field: null
		},
		emptyId: 404,
		reference: 'remembered_account',
		line: ['forget_remembered_account', 'remembered_account']
	}
] as const)('$action', ({ action, service, done, success, error, emptyId, reference, line }) => {
	it('deletes for the caller, says so, and logs one line', async () => {
		service.mockResolvedValue(done);
		expect(await run(action, { id: 'row-000001', userId: 'user-b' })).toEqual(success);
		expect(service).toHaveBeenCalledWith('user-a', 'row-000001');
		expect(lines('sensitive_delete')).toEqual([deleted(line[0], line[1])]);
	});

	it('answers one same 404 for an id that does not resolve, and logs no delete', async () => {
		service.mockResolvedValue('not-found');
		expect(await run(action, { id: 'row-of-user-b' })).toMatchObject({ status: 404, data: error });
		expect(lines('sensitive_delete')).toEqual([]);
		expect(lines('authz_fail')).toEqual([refused(reference)]);
	});

	it('refuses an empty id before the service', async () => {
		expect((await run(action, { id: '  ' })).status).toBe(emptyId);
		expect(service).not.toHaveBeenCalled();
	});
});

/**
 * The account service answers a refused reference with a sentinel the route maps to 400, not 404, so
 * no 404 gate can see this site (L4a).
 */
describe('renameAccount, with the real service', () => {
	it('on the account of another member: one authz_fail line, and the 400', async () => {
		expect(await run('renameAccount', { id: 'acc-foreign-000001', newName: 'Livret A' })).toEqual(
			expect.objectContaining({
				status: 400,
				data: { accountsError: m.accounts_error_not_found(), field: null }
			})
		);
		expect(lines('authz_fail')).toEqual([refused('account')]);
	});

	it('on an account of the caller: none', async () => {
		expect(await run('renameAccount', { id: 'acc-owned-0000001', newName: 'Livret A' })).toEqual({
			accountsSuccess: m.accounts_success_renamed()
		});
		expect(lines('authz_fail')).toEqual([]);
	});
});
