import * as m from '$lib/paraglide/messages';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The action under test reaches the database only through `createManualTransaction`, mocked below;
// the stub keeps every other module this route imports from opening a client.
const userUpdate = vi.hoisted(() => vi.fn(async (_args: unknown) => ({})));
vi.mock('$lib/server/db', () => ({ prisma: { user: { update: userUpdate } } }));

vi.hoisted(() => {
	process.env.RATE_LIMIT_HASH_SECRET ??= 'a1'.repeat(32);
});
const logged = vi.hoisted(() => [] as unknown[]);
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: unknown) => {
		logged.push(event);
	}
}));

const dashboard = vi.hoisted(() => ({
	createManualTransaction: vi.fn(async () => ({ id: 'transaction-a', added: true })),
	readAccountTransactionSpan: vi.fn()
}));
vi.mock('$lib/server/budget/dashboard', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/budget/dashboard')>()),
	...dashboard
}));

const { actions } = await import('./+page.server');
const { logUserPseudonym } = await import('$lib/server/logging/pseudonym');
const testUser = { id: 'user-a', email: 'a@example.test', role: 'USER' as const };

async function createTransaction(input: Record<string, string>) {
	const formData = new FormData();
	for (const [key, value] of Object.entries(input)) formData.set(key, value);
	return (await (
		actions.createTransaction as (event: {
			locals: { user: typeof testUser };
			request: Request;
		}) => Promise<unknown>
	)({
		locals: { user: testUser },
		request: new Request('http://localhost/?/createTransaction', { method: 'POST', body: formData })
	})) as { status?: number; createTransactionSuccess?: boolean };
}

const FIELDS = {
	date: '2026-06-01',
	label: 'Boulangerie',
	direction: 'expense',
	amount: '4.20',
	category: 'Alimentation'
};

/**
 * #1087 piece 2: a manual transaction writes `sensitive_create`, scope transaction, after
 * `createManualTransaction` returns. Wire names as literals.
 */
describe('#1087: createTransaction writes sensitive_create', () => {
	type Line = { event: string; attributes: Record<string, unknown> };
	const creates = () => (logged as Line[]).filter((line) => line.event === 'sensitive_create');

	beforeEach(() => {
		vi.clearAllMocks();
		logged.length = 0;
	});

	afterEach(() => {
		dashboard.createManualTransaction.mockReset();
		dashboard.createManualTransaction.mockImplementation(async () => ({
			id: 'transaction-a',
			added: true
		}));
	});

	// Separates "the route logs a created transaction" from "the route writes nothing on create".
	it('a created transaction: one line, operation create_transaction, scope transaction', async () => {
		await createTransaction(FIELDS);
		expect(creates()).toEqual([
			{
				event: 'sensitive_create',
				attributes: {
					'budgetpilot.user.pseudonym': logUserPseudonym(testUser.id),
					'budgetpilot.data.operation': 'create_transaction',
					'budgetpilot.data.scope': 'transaction'
				}
			}
		]);
	});

	it('hands the note over with the transaction', async () => {
		await createTransaction({ ...FIELDS, note: 'Pour Léa' });
		expect(dashboard.createManualTransaction).toHaveBeenCalledWith(
			testUser.id,
			expect.objectContaining({ note: 'Pour Léa' }),
			undefined
		);
	});

	// #1750. Separates "sent again, the first answer" from "a second line for one transaction".
	it('a form sent again is saved all the same, and writes no second line', async () => {
		dashboard.createManualTransaction.mockResolvedValueOnce({ id: 'transaction-a', added: false });
		const result = await createTransaction({ ...FIELDS, formKey: 'key-of-the-form' });
		expect(result).toEqual({ createTransactionSuccess: true });
		expect(dashboard.createManualTransaction).toHaveBeenCalledWith(
			testUser.id,
			expect.anything(),
			'key-of-the-form'
		);
		expect(creates()).toEqual([]);
	});

	// Green today; separates "line after the create returned" from "line before the call".
	it('a refused transaction writes none', async () => {
		dashboard.createManualTransaction.mockRejectedValueOnce(new Error('invalid amount'));
		const result = await createTransaction({ ...FIELDS, amount: 'abc' });
		expect({ status: result.status, lines: creates() }).toEqual({ status: 400, lines: [] });
	});
});

/**
 * The type decides the sign: a phone's decimal keypad has no minus key, so an expense could not be
 * entered there. Asserted on what reaches the writer, which stores a signed amount.
 */
describe('createTransaction reads the sign from the type', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});
	const written = () =>
		(dashboard.createManualTransaction.mock.calls as unknown[][]).map(
			(call) => (call[1] as { amount: string }).amount
		);

	it.each([
		['expense', '4,20', '-4,20'],
		['expense', ' 4,20 ', '-4,20'],
		['income', '4,20', '4,20'],
		// A minus typed out of habit says the same thing as the type.
		['expense', '-4,20', '-4,20'],
		['expense', '\u22124,20', '-4,20'],
		['income', '+4,20', '4,20']
	])('%s %j is written as %j', async (direction, amount, signed) => {
		const result = await createTransaction({ ...FIELDS, direction, amount });
		expect(result).toEqual({ createTransactionSuccess: true });
		expect(written()).toEqual([signed]);
	});

	// A sign that contradicts the type is refused, never guessed. The reason is asserted, so an « invalid amount » for another cause cannot pass.
	it.each([
		['income', '-4,20'],
		['income', ' - 4,20'],
		['income', '\u22124,20'],
		['income', '+-4,20'],
		['expense', '+4,20'],
		['expense', '--4,20']
	])('%s %j is refused, naming the sign', async (direction, amount) => {
		const result = await createTransaction({ ...FIELDS, direction, amount });
		expect(result).toMatchObject({
			status: 400,
			data: { createTransactionError: m.dashboard_error_amount_signed() }
		});
		expect(written()).toEqual([]);
	});

	// No type is a page loaded before this release, or a request written by hand: storing « 4,20 » as
	// income would be data written wrong that looks right.
	it.each([undefined, '', 'both', 'constructor'])(
		'a type of %j writes nothing',
		async (direction) => {
			const { direction: _direction, ...rest } = FIELDS;
			const result = await createTransaction(
				direction === undefined ? rest : { ...rest, direction }
			);
			expect(result).toMatchObject({
				status: 400,
				data: { createTransactionError: m.scheduled_error_choice() }
			});
			expect(written()).toEqual([]);
		}
	);
});

/** #1882: the member comes from the session, and only a layout made of known blocks is written. */
describe('saveLayout', () => {
	const save = async (fields: Record<string, string>) => {
		const body = new FormData();
		for (const [key, value] of Object.entries(fields)) body.set(key, value);
		return (actions.saveLayout as (event: unknown) => Promise<unknown>)({
			locals: { user: testUser },
			request: new Request('http://localhost/?/saveLayout', { method: 'POST', body })
		});
	};
	beforeEach(() => vi.clearAllMocks());

	it('writes the session’s own row, whatever member the form names', async () => {
		const result = await save({
			userId: 'user-b',
			layout:
				'{"grid":[{"name":"analysis","x":0,"w":7,"h":2},{"name":"weather","x":0,"w":7,"h":2}],"order":["forecast","weather","analysis"],"hidden":["transactions","budgets","goals","bills"]}'
		});
		expect(result).toEqual({ saveLayoutSuccess: true });
		expect(userUpdate.mock.calls).toEqual([
			[
				{
					where: { id: 'user-a' },
					data: {
						dashboardLayout:
							'{"grid":[{"name":"analysis","x":0,"w":7,"h":2},{"name":"forecast","x":7,"w":5,"h":8}],"order":["forecast","analysis"],"hidden":["transactions","budgets","goals","bills"]}'
					}
				}
			]
		]);
	});

	it.each([
		['nothing', {}],
		['no JSON', { layout: '{"grid":' }],
		['another shape', { layout: '{"grid":"bills","order":null,"hidden":[]}' }],
		[
			'a flood',
			{ layout: JSON.stringify({ grid: null, order: Array(500).fill('bills'), hidden: [] }) }
		]
	])('refuses %s and writes nothing', async (_name, fields: Record<string, string>) => {
		expect(await save(fields)).toMatchObject({ status: 400, data: { saveLayoutError: true } });
		expect(userUpdate).not.toHaveBeenCalled();
	});
});
