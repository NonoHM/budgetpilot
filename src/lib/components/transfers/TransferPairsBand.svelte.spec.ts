import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import TransferPairsBand from './TransferPairsBand.svelte';
import * as m from '$lib/paraglide/messages';
import { getLocale } from '$lib/paraglide/runtime';
import { formatCents as formatInLocale } from '$lib/domain/budget';
import type { Denomination } from '$lib/domain/money';

const formatCents = (cents: number, denomination?: Denomination) =>
	formatInLocale(cents, undefined, denomination);
import { MAX_PAIRS_PER_REQUEST } from '$lib/domain/transferPair';

// #1189. Synthetic accounts and amounts; the band only draws what the server proposed.
const PAIR = {
	outId: 'out-1',
	inId: 'in-1',
	fromAccount: 'Compte courant',
	toAccount: 'Livret A',
	outDate: '2026-03-10',
	inDate: '2026-03-12',
	amountCents: 50000,
	currency: 'EUR',
	exponent: 2,
	inAmountCents: 50000,
	inCurrency: 'EUR',
	inExponent: 2
};
const SECOND = {
	...PAIR,
	outId: 'out-2',
	inId: 'in-2',
	toAccount: 'PEL',
	amountCents: 15000,
	inAmountCents: 15000
};
const iso = (value: string) => value;

describe('TransferPairsBand.svelte', () => {
	// #1900: the server sends the first pairs only, and the band says so.
	it('counts every pair in its title, and says how many are shown', async () => {
		const props = {
			pairs: [PAIR, SECOND],
			ambiguousCount: 0,
			formatAmount: formatCents,
			formatDate: iso
		};
		const { rerender } = await render(TransferPairsBand, { ...props, total: 1100 });
		await expect
			.element(page.getByText(m.transfer_pairs_title_many({ count: 1100 })))
			.toBeInTheDocument();
		const shown = page.getByText(m.transfer_pairs_shown({ shown: 2, count: 1100 }));
		await expect.element(shown).toBeInTheDocument();
		await rerender({ ...props, total: 2 });
		await expect.element(shown).not.toBeInTheDocument();
	});

	// #1900: three at most above the transactions, and no press that links a pair left out of sight.
	it('shows three pairs, then the others on demand, and « Link all » only with them', async () => {
		const pairs = Array.from({ length: 4 }, (_, i) => ({
			...PAIR,
			outId: `out-${i}`,
			inId: `in-${i}`
		}));
		const { rerender } = await render(TransferPairsBand, {
			pairs,
			ambiguousCount: 0,
			formatAmount: formatCents,
			formatDate: iso
		});
		const seeAll = page.getByRole('button', { name: m.dashboard_todo_see_all() });
		const linkAll = page.getByRole('button', { name: m.transfer_pairs_link_all({ count: 4 }) });
		await expect.element(seeAll).toHaveAttribute('aria-expanded', 'false');
		expect(page.getByRole('listitem').elements()).toHaveLength(3);
		await expect.element(linkAll).not.toBeInTheDocument();
		await seeAll.click();
		await expect.element(linkAll).toBeVisible();
		expect(page.getByRole('listitem').elements()).toHaveLength(4);
		await page.getByRole('button', { name: m.dashboard_todo_show_less() }).click();
		await expect.element(linkAll).not.toBeInTheDocument();
		// Three fit: nothing to unfold, and all of them are on screen.
		await rerender({ pairs: pairs.slice(0, 3) });
		await expect.element(seeAll).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: m.transfer_pairs_link_all({ count: 3 }) }))
			.toBeVisible();
	});

	// #1455: a transfer between two currencies shows what left, what arrived, and the rate implied.
	it('shows both amounts and the implied rate for a pair in two currencies', async () => {
		const cross = {
			...PAIR,
			toAccount: 'Dollar account',
			amountCents: 10_000,
			inAmountCents: 11_680,
			inCurrency: 'USD'
		};
		await render(TransferPairsBand, {
			pairs: [cross],
			ambiguousCount: 0,
			formatAmount: formatCents,
			formatDate: iso
		});
		const band = page.getByTestId('transfer-pairs-band');
		await expect.element(band).toBeVisible();
		const text = band.element().textContent ?? '';
		expect(text).toContain(formatCents(10_000));
		expect(text).toContain(formatCents(11_680, { currency: 'USD', exponent: 2 }));
		const rate = new Intl.NumberFormat(getLocale(), { maximumSignificantDigits: 4 }).format(1.168);
		await expect
			.element(page.getByTestId('transfer-pair-rate'))
			.toHaveTextContent(m.transfer_pairs_rate({ from: 'EUR', rate, to: 'USD' }));
	});

	// #1455 critique: a screen reader heard only what left, never what arrived, on a pair whose
	// received amount is the fact being matched. Red when the button keeps the one-currency name.
	it('names what arrived on the Link button of a pair in two currencies', async () => {
		await render(TransferPairsBand, {
			pairs: [
				{
					...PAIR,
					toAccount: 'Dollar account',
					amountCents: 10_000,
					inAmountCents: 11_680,
					inCurrency: 'USD'
				}
			],
			ambiguousCount: 0,
			formatAmount: formatCents,
			formatDate: iso
		});
		await expect
			.element(
				page.getByRole('button', {
					name: m.transfer_pairs_link_aria_received({
						amount: formatCents(10_000),
						from: 'Compte courant',
						to: 'Dollar account',
						received: formatCents(11_680, { currency: 'USD', exponent: 2 })
					}),
					exact: true
				})
			)
			.toBeVisible();
	});

	it('shows one amount and no rate for a pair in one currency', async () => {
		await render(TransferPairsBand, {
			pairs: [PAIR],
			ambiguousCount: 0,
			formatAmount: formatCents,
			formatDate: iso
		});
		await expect.element(page.getByTestId('transfer-pair-rate')).not.toBeInTheDocument();
	});

	it('renders nothing when the server proposed no pair, even with ambiguous legs', async () => {
		await render(TransferPairsBand, {
			pairs: [],
			ambiguousCount: 3,
			formatAmount: formatCents,
			formatDate: iso
		});
		await expect.element(page.getByTestId('transfer-pairs-band')).not.toBeInTheDocument();
	});

	it('names each pair by its route and amount, and posts both ids for it', async () => {
		const { container } = await render(TransferPairsBand, {
			pairs: [PAIR],
			ambiguousCount: 0,
			formatAmount: formatCents,
			formatDate: iso
		});
		const link = page.getByRole('button', {
			name: m.transfer_pairs_link_aria({
				amount: formatCents(50000),
				from: 'Compte courant',
				to: 'Livret A'
			})
		});
		await expect.element(link).toBeVisible();
		await expect
			.element(page.getByRole('heading', { level: 2 }))
			.toHaveTextContent(m.transfer_pairs_title_one());
		const form = container.querySelector('form[action="?/linkTransferPair"]')!;
		const posted = Object.fromEntries(new FormData(form as HTMLFormElement));
		expect(posted).toEqual({ outId: 'out-1', inId: 'in-1' });
	});

	it('offers « Link all » only when there is more than one pair', async () => {
		const { rerender } = await render(TransferPairsBand, {
			pairs: [PAIR],
			ambiguousCount: 0,
			formatAmount: formatCents,
			formatDate: iso
		});
		// The label a one-pair band WOULD carry, so the absence is checked on the right name.
		const one = page.getByRole('button', { name: m.transfer_pairs_link_all({ count: 1 }) });
		await expect.element(one).not.toBeInTheDocument();
		await rerender({ pairs: [PAIR, SECOND] });
		await expect
			.element(page.getByRole('button', { name: m.transfer_pairs_link_all({ count: 2 }) }))
			.toBeVisible();
	});

	// Passes 1189-code-1A N19, 1B N16: the count is TRANSACTIONS (legs), under a title counting
	// transfers, so the sentence names its own unit. Compared as the whole sentence, in French
	// because the component suite pins that locale (vitest.client.setup.ts).
	// Pass 1189-code-3 N13: one press links at most MAX_PAIRS_PER_REQUEST, and the button says so.
	it('names on « Link all » what one press links, never more than the cap', async () => {
		const many = Array.from({ length: MAX_PAIRS_PER_REQUEST + 1 }, (_, i) => ({
			...PAIR,
			outId: `out-${i}`,
			inId: `in-${i}`
		}));
		await render(TransferPairsBand, {
			pairs: many,
			ambiguousCount: 0,
			formatAmount: formatCents,
			formatDate: iso
		});
		await page.getByRole('button', { name: m.dashboard_todo_see_all() }).click();
		await expect
			.element(
				page.getByRole('button', {
					name: m.transfer_pairs_link_all({ count: MAX_PAIRS_PER_REQUEST })
				})
			)
			.toBeVisible();
	});

	it('says how many transactions were left out, naming the unit', async () => {
		await render(TransferPairsBand, {
			pairs: [PAIR],
			ambiguousCount: 3,
			formatAmount: formatCents,
			formatDate: iso
		});
		await expect
			.element(page.getByText(m.transfer_pairs_ambiguous_many({ count: 3 })))
			.toHaveTextContent(
				'3 autres transactions ne sont pas proposées, faute de correspondance certaine.'
			);
	});

	it('shows one date when both legs share it, and both otherwise', async () => {
		const { rerender } = await render(TransferPairsBand, {
			pairs: [PAIR],
			ambiguousCount: 0,
			formatAmount: formatCents,
			formatDate: iso
		});
		await expect.element(page.getByText('2026-03-10 – 2026-03-12')).toBeVisible();
		await rerender({ pairs: [{ ...PAIR, inDate: PAIR.outDate }] });
		await expect.element(page.getByText('2026-03-10', { exact: true })).toBeVisible();
	});

	// Passes 1189-code-1A N21, 1B N17: the window is symmetric, so money can arrive dated first.
	it('reads the range from the earlier date to the later one, whichever leg is first', async () => {
		await render(TransferPairsBand, {
			pairs: [{ ...PAIR, outDate: '2026-01-05', inDate: '2026-01-03' }],
			ambiguousCount: 0,
			formatAmount: formatCents,
			formatDate: iso
		});
		await expect.element(page.getByText('2026-01-03 – 2026-01-05')).toBeVisible();
	});
});

// #1451: a pair is shown in its legs' own currency, never in the base.
describe('TransferPairsBand.svelte, a pair in yen', () => {
	it('shows the amount at the pair exponent', async () => {
		await render(TransferPairsBand, {
			// Both legs in JPY: a one-currency pair, so the name carries no received amount.
			pairs: [
				{
					...PAIR,
					amountCents: 50000,
					currency: 'JPY',
					exponent: 0,
					inAmountCents: 50000,
					inCurrency: 'JPY',
					inExponent: 0
				}
			],
			ambiguousCount: 0,
			formatAmount: formatCents,
			formatDate: iso
		});
		const link = page.getByRole('button', { name: /Compte courant/ });
		await expect.element(link).toHaveAccessibleName(/50[\s\u202f.,]?000/);
		await expect.element(link).not.toHaveAccessibleName(/€|,00/);
	});
});

// #1794: one unwrapped line of 135 characters, centred on a button at the right edge.
describe('TransferPairsBand.svelte, the explanation', () => {
	it.each([320, 390, 1280])('is whole on screen at %i, opened by a tap', async (width) => {
		await page.viewport(width, 800);
		await render(TransferPairsBand, {
			pairs: [PAIR],
			ambiguousCount: 0,
			formatAmount: formatCents,
			formatDate: iso
		});
		const button = page.getByRole('button', { name: m.transfer_pairs_info(), exact: true });
		// A finger gives a press and, on iOS, no focus.
		button.element().dispatchEvent(new MouseEvent('click', { bubbles: true }));
		const tip = page.getByRole('tooltip');
		await expect.element(tip).toHaveTextContent(m.transfer_pairs_info());
		const text = document.createRange();
		text.selectNodeContents(tip.element());
		const [drawn, bubble] = [text, tip.element()].map((box) => box.getBoundingClientRect());
		expect(bubble.left).toBeGreaterThanOrEqual(0);
		expect(bubble.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
		expect(drawn.left).toBeGreaterThanOrEqual(bubble.left);
		expect(drawn.right).toBeLessThanOrEqual(bubble.right);
	});
});
