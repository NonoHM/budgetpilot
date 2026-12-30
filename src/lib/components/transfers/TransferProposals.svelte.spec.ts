import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import TransferProposals from './TransferProposals.svelte';
import * as m from '$lib/paraglide/messages';

/** What the page does once an action has answered; each test says how. */
const applied = vi.hoisted(() => ({ update: async () => {} }));
vi.mock('$lib/forms/enhance', () => ({
	enhance: (
		form: HTMLFormElement,
		submitting: (input: {
			submitter: HTMLElement | null;
		}) => (answer: { update: () => Promise<void>; result: { type: 'success' } }) => Promise<void>
	) => {
		form.addEventListener('submit', (event) => {
			event.preventDefault();
			const { submitter } = event as SubmitEvent;
			void submitting({ submitter })({
				update: () => applied.update(),
				result: { type: 'success' }
			});
		});
	}
}));

// #1917. Synthetic accounts and amounts.
const pair = (toAccount: string) => ({
	outId: `out-${toAccount}`,
	inId: `in-${toAccount}`,
	fromAccount: 'Courant',
	toAccount,
	outDate: '2026-03-10',
	inDate: '2026-03-12',
	amountCents: 50000,
	currency: 'EUR',
	exponent: 2,
	inAmountCents: 50000,
	inCurrency: 'EUR',
	inExponent: 2,
	outLabel: 'VIREMENT',
	inLabel: 'VIREMENT RECU'
});
const answer = (...accounts: string[]) => ({
	pairs: accounts.map(pair),
	total: accounts.length,
	ambiguousCount: 0
});
const route = (to: string) =>
	page.getByText(m.transfer_pairs_route({ from: 'Courant', to }), { exact: true });
const props = {
	formatAmount: (cents: number) => String(cents),
	formatDate: (iso: string) => iso
};

/** Each request waits here until the test answers it. */
function heldRequests() {
	const asked: { url: string; answer: (body: unknown, status?: number) => void }[] = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(
			(url: string) =>
				new Promise<Response>((done) =>
					asked.push({
						url,
						answer: (body, status = 200) => done(new Response(JSON.stringify(body), { status }))
					})
				)
		)
	);
	return asked;
}

afterEach(() => vi.unstubAllGlobals());

describe('TransferProposals.svelte', () => {
	it('draws what came with the page and asks for nothing', async () => {
		const asked = heldRequests();
		await render(TransferProposals, { ...props, proposals: answer('Livret'), visit: {} });
		await expect.element(route('Livret')).toBeVisible();
		await new Promise((done) => setTimeout(done, 400));
		expect(asked).toHaveLength(0);
	});

	it('asks after the page, and links nothing from an answer being replaced', async () => {
		const asked = heldRequests();
		const { rerender } = await render(TransferProposals, { ...props, proposals: null, visit: {} });
		await vi.waitFor(() => expect(asked).toHaveLength(1));
		expect(asked[0].url).toBe('/transactions/transfer-pairs');
		asked[0].answer(answer('Livret', 'PEL'));
		await expect.element(route('Livret')).toBeVisible();
		const link = page.getByRole('button', { name: /Livret/ });
		await expect.element(link).toBeEnabled();

		await rerender({ visit: {} });
		await expect.element(route('Livret')).toBeVisible();
		await expect.element(link).toBeDisabled();
		await expect
			.element(page.getByRole('button', { name: m.transfer_pairs_link_all({ count: 2 }) }))
			.toBeDisabled();

		await vi.waitFor(() => expect(asked).toHaveLength(2));
		asked[1].answer(answer('PEL'));
		await expect.element(route('Livret')).not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: /PEL/ })).toBeEnabled();
	});

	it('drops an answer that a later visit overtook', async () => {
		const asked = heldRequests();
		const { rerender } = await render(TransferProposals, { ...props, proposals: null, visit: {} });
		await vi.waitFor(() => expect(asked).toHaveLength(1));
		await rerender({ visit: {} });
		await vi.waitFor(() => expect(asked).toHaveLength(2));
		asked[1].answer(answer('PEL'));
		await expect.element(route('PEL')).toBeVisible();
		asked[0].answer(answer('Livret'));
		await new Promise((done) => setTimeout(done, 100));
		await expect.element(route('Livret')).not.toBeInTheDocument();
		await expect.element(route('PEL')).toBeVisible();
	});

	it('hides the band when a refresh fails: its pairs may be linked already', async () => {
		const asked = heldRequests();
		const { rerender } = await render(TransferProposals, { ...props, proposals: null, visit: {} });
		await vi.waitFor(() => expect(asked).toHaveLength(1));
		asked[0].answer(answer('Livret'));
		await expect.element(route('Livret')).toBeVisible();
		await rerender({ visit: {} });
		await vi.waitFor(() => expect(asked).toHaveLength(2));
		asked[1].answer({}, 500);
		await expect.element(route('Livret')).not.toBeInTheDocument();
	});

	it('asks once for visits that follow each other', async () => {
		const asked = heldRequests();
		const { rerender } = await render(TransferProposals, { ...props, proposals: null, visit: {} });
		for (let i = 0; i < 4; i += 1) await rerender({ visit: {} });
		await vi.waitFor(() => expect(asked).toHaveLength(1));
		await new Promise((done) => setTimeout(done, 400));
		expect(asked).toHaveLength(1);
	});

	it('gives the focus to the next pair once the linked one has left', async () => {
		const asked = heldRequests();
		const { rerender } = await render(TransferProposals, { ...props, proposals: null, visit: {} });
		await vi.waitFor(() => expect(asked).toHaveLength(1));
		asked[0].answer(answer('Livret', 'PEL'));
		const link = page.getByRole('button', { name: /Livret/ });
		await expect.element(link).toBeEnabled();
		applied.update = async () => {
			await rerender({ visit: {} });
			// SvelteKit blurs what has the focus once it applies an action's result.
			(document.activeElement as HTMLElement).blur();
		};
		await link.click();
		await vi.waitFor(() => expect(asked).toHaveLength(2));
		asked[1].answer(answer('PEL'));
		await expect.element(page.getByRole('button', { name: /PEL/ })).toHaveFocus();
	});

	it('forgets a late answer once proposals come with the page', async () => {
		const asked = heldRequests();
		const { rerender } = await render(TransferProposals, { ...props, proposals: null, visit: {} });
		await vi.waitFor(() => expect(asked).toHaveLength(1));
		asked[0].answer(answer('Livret'));
		await expect.element(route('Livret')).toBeVisible();
		await rerender({ proposals: answer('PEL'), visit: {} });
		await expect.element(route('PEL')).toBeVisible();
		await rerender({ proposals: null, visit: {} });
		await expect.element(route('Livret')).not.toBeInTheDocument();
	});
});
