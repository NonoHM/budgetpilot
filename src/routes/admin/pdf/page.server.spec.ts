import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PDF_STYLE } from '$lib/pdf/style';
import { requestEvent } from '$lib/testing/requestEvent';

const store = vi.hoisted(() => ({
	readPdfStyles: vi.fn(),
	savePdfStyle: vi.fn(async () => {}),
	savePdfLogo: vi.fn(async () => true),
	resetPdfStyle: vi.fn(async () => {})
}));
vi.mock('$lib/server/pdf/style', () => store);
const logAdminAction = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/logging/authz', async (original) => ({
	...(await original<object>()),
	logAdminAction
}));

const { actions, load } = await import('./+page.server');

const ADMIN = { id: 'admin', role: 'ADMIN', mustChangePassword: false };
const MEMBER = { ...ADMIN, id: 'member', role: 'USER' };
const FORM = { ...DEFAULT_PDF_STYLE, totals: 'on', categories: 'on' };
const event = (user: object | null, fields: Record<string, string | Blob> = FORM) => {
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.set(name, value);
	const request = new Request('http://localhost/admin/pdf', { method: 'POST', body });
	return requestEvent({ locals: { user }, request });
};
const statusOf = (run: () => unknown) =>
	Promise.resolve()
		.then(run)
		.then(
			(answer) => (answer as { status?: number } | undefined)?.status ?? 200,
			(refusal: { status?: number }) => refusal.status
		);
const written = () =>
	[store.savePdfStyle, store.savePdfLogo, store.resetPdfStyle].flatMap((one) => one.mock.calls);

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllEnvs());

describe('/admin/pdf', () => {
	it.each(['save', 'logo', 'reset'] as const)(
		'%s is the administrator’s alone, and writes nothing for anyone else',
		async (name) => {
			expect(await statusOf(() => actions[name](event(MEMBER) as never))).toBe(403);
			expect([await statusOf(() => load(event(MEMBER))), written()]).toEqual([403, []]);
		}
	);

	it.each(['save', 'logo', 'reset'] as const)(
		'%s is refused while the panel is off',
		async (name) => {
			vi.stubEnv('BP_ADMIN_SETTINGS', 'off');
			expect(await statusOf(() => actions[name](event(ADMIN) as never))).toBe(403);
			expect(written()).toEqual([]);
		}
	);

	it('saves everyone’s start, and logs who did', async () => {
		await actions.save(event(ADMIN) as never);
		expect(store.savePdfStyle).toHaveBeenCalledWith('instance', DEFAULT_PDF_STYLE);
		expect(logAdminAction.mock.calls).toEqual([['admin', 'change_pdf_style']]);
	});

	it('refuses a look that is not offered and a logo it cannot draw, without a log line', async () => {
		store.savePdfLogo.mockResolvedValueOnce(false);
		expect([
			await statusOf(() => actions.save(event(ADMIN, { ...FORM, face: 'comic' }) as never)),
			await statusOf(() => actions.logo(event(ADMIN, { logo: 'a text' }) as never)),
			await statusOf(() => actions.logo(event(ADMIN, { logo: new Blob(['x']) }) as never))
		]).toEqual([400, 400, 400]);
		expect([store.savePdfStyle.mock.calls, logAdminAction.mock.calls]).toEqual([[], []]);
	});
});
