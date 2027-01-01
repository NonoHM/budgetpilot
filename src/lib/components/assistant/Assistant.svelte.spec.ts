import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import { createConversation } from '$lib/assistant/conversation.svelte';
import { QUESTION_MAX_CHARS } from '$lib/assistant/limits';
import { overwriteGetLocale } from '$lib/paraglide/runtime';
import type { AssistantAccess } from '$lib/server/assistant/access';
import { amount } from '$lib/server/assistant/card';

const nav = vi.hoisted(() => ({
	after: [] as ((change: { from: { url: URL } | null; to: { url: URL } | null }) => void)[],
	reread: [] as string[],
	onreread: async () => {}
}));
vi.mock('$app/navigation', () => ({
	afterNavigate: (run: (typeof nav.after)[number]) => void nav.after.push(run),
	invalidate: async (key: string) => {
		nav.reread.push(key);
		await nav.onreread();
	}
}));

import Assistant from './Assistant.svelte';

/** The bubble, and the column or the screen it opens (#1575), against a server the test plays. */

const LOCAL = { state: 'on', host: null } as const;
const REMOTE = { state: 'ask', host: 'ai.example.com' } as const;
const card = {
	card: {
		tool: 'get_totals',
		arguments: { period: '2026-12', kind: 'expense' },
		data: {
			from: '2026-12-01',
			to: '2026-12-31',
			spent: amount(142050, { currency: 'EUR', exponent: 2 }),
			transactions: 41
		},
		href: '/transactions?from=2026-12-01&to=2026-12-31'
	}
};
const says = (text: string) => ({ answer: { kind: 'text', segments: [{ kind: 'text', text }] } });

let posts: { question: string; history?: unknown; signal: AbortSignal }[];
let choices: object[];
let keeps: number;
let streams: ReadableStreamDefaultController<Uint8Array>[];
const send = (...lines: object[]) =>
	streams
		.at(-1)!
		.enqueue(new TextEncoder().encode(lines.map((line) => `${JSON.stringify(line)}\n`).join('')));

beforeEach(async () => {
	[posts, choices, streams, keeps] = [[], [], [], 204];
	nav.onreread = async () => {};
	nav.after.length = nav.reread.length = 0;
	overwriteGetLocale(() => 'en');
	// A month is written with its year when it is another one.
	vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-15T12:00:00Z') });
	await page.viewport(1280, 800);
	vi.stubGlobal('fetch', async (_: string, { method, body, signal }: RequestInit) => {
		const sent = JSON.parse(body as string);
		if (method === 'PUT') {
			choices.push(sent);
			return new Response(null, { status: keeps });
		}
		posts.push({ ...sent, signal: signal! });
		const stream = new ReadableStream<Uint8Array>({ start: (own) => void streams.push(own) });
		return new Response(stream, { headers: { 'content-type': 'application/x-ndjson' } });
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	overwriteGetLocale(() => 'fr');
});

async function show(access: AssistantAccess = LOCAL) {
	let now = access;
	const conversation = createConversation({ host: () => now.host, onAccessChanged: () => {} });
	const view = await render(Assistant, { access, conversation });
	const rerender = (next: { access: AssistantAccess }) => {
		now = next.access;
		return view.rerender(next);
	};
	return {
		...view,
		rerender,
		conversation,
		openWith: (view.component as unknown as Assistant).openWith
	};
}
const bubble = () => page.getByRole('button', { name: 'AI assistant', exact: true });
const column = () => page.getByRole('complementary', { name: 'AI assistant' });
const screen_ = () => page.getByRole('dialog', { name: 'AI assistant' });
const field = () => page.getByRole('textbox', { name: 'Question' });
const status = () => document.querySelector('[data-assistant] [role=status]')!.textContent;
async function ask(question: string) {
	await field().fill(question);
	await userEvent.keyboard('{Enter}');
	await vi.waitFor(() => expect(posts.at(-1)?.question).toBe(question));
}
async function answered(question: string, text: string) {
	await ask(question);
	await vi.waitFor(() => send(card, says(text)));
	await expect.element(page.getByText(text).last()).toBeInTheDocument();
}

describe('opening and closing', () => {
	it('the bubble opens a column with the field ready, and Escape gives the focus back', async () => {
		await show();
		await bubble().click();
		await expect.element(column()).toBeVisible();
		await expect.element(field()).toHaveFocus();
		await userEvent.keyboard('{Escape}');
		await expect.element(column()).not.toBeInTheDocument();
		await expect.element(bubble()).toHaveFocus();
	});

	it('on a phone it is a dialog of its own, which keeps the focus and not the keyboard open', async () => {
		await page.viewport(390, 844);
		await show();
		await bubble().click();
		await expect.element(screen_()).toHaveAttribute('aria-modal', 'true');
		await expect.element(screen_()).toHaveFocus();
		for (let press = 0; press < 12; press++) {
			await userEvent.keyboard('{Tab}');
			expect(screen_().element().contains(document.activeElement)).toBe(true);
		}
	});

	it('opened from elsewhere with a question, it asks it at once and goes back there', async () => {
		const from = document.createElement('button');
		document.body.append(from);
		from.focus();
		const { component } = await show();
		await (component as unknown as Assistant).openWith('Why?');
		await vi.waitFor(() => expect(posts).toMatchObject([{ question: 'Why?' }]));
		await page.getByRole('button', { name: 'Close' }).click();
		await expect.element(column()).not.toBeInTheDocument();
		expect(document.activeElement).toBe(from);
		from.remove();
	});

	it('goes from a computer to a phone and back with the focus in it, and says nothing again', async () => {
		await show();
		await bubble().click();
		await answered('Why?', 'Rent.');
		await page.viewport(390, 800);
		await expect.element(screen_()).toHaveFocus();
		expect(status()).toBe('');
		await page.viewport(1280, 800);
		await expect.element(field()).toHaveFocus();
	});

	it('Escape closes an explanation, then the window, and the page never hears it', async () => {
		const heard = vi.fn();
		await show();
		await bubble().click();
		window.addEventListener('keydown', heard);
		try {
			await page
				.getByRole('complementary')
				.getByRole('button', { name: /An AI can be wrong/ })
				.click();
			await expect.element(page.getByRole('tooltip')).toBeVisible();
			await userEvent.keyboard('{Escape}');
			await expect.element(page.getByRole('tooltip')).not.toBeInTheDocument();
			await expect.element(column()).toBeVisible();
			await userEvent.keyboard('{Escape}');
			await expect.element(column()).not.toBeInTheDocument();
			expect(heard).not.toHaveBeenCalled();
		} finally {
			window.removeEventListener('keydown', heard);
		}
	});

	it('turned off while it is open, it says so and offers nothing', async () => {
		const { rerender } = await show();
		await bubble().click();
		await rerender({ access: { state: 'off', host: null } });
		await expect.element(page.getByText(/Assistant turned off/)).toBeVisible();
		await expect.element(field()).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: 'Which budgets need watching?' }))
			.not.toBeInTheDocument();
	});

	it('switched off there is neither a bubble nor a window', async () => {
		await show({ state: 'off', host: null });
		await expect.element(bubble()).not.toBeInTheDocument();
	});

	const moves = (to: string) =>
		nav.after.forEach((run) =>
			run({ from: { url: new URL('http://a/') }, to: { url: new URL(to, 'http://a') } })
		);
	it.each([
		[390, '/budgets', false],
		[1280, '/budgets', true],
		[1280, '/transactions?selected=t1', false],
		[1700, '/transactions?selected=t1', true]
	])('at %d px, once on %s, it is still open: %s', async (width, to, open) => {
		await page.viewport(width, 800);
		await show();
		await bubble().click();
		await expect.element(page.getByText('A question about these accounts?')).toBeVisible();
		moves(to);
		await new Promise((done) => setTimeout(done, 400));
		expect(document.querySelector('[data-assistant]') !== null).toBe(open);
	});
});

describe('a question', () => {
	it('shows the figures first, then the sentence, and says both to a screen reader', async () => {
		await show();
		await bubble().click();
		expect(status()).toBe('');
		await page.getByRole('button', { name: 'Which budgets need watching?' }).click();
		await vi.waitFor(() => expect(status()).toBe('Reading the accounts…'));
		await vi.waitFor(() => send(card));
		await expect.element(page.getByText('€1,420.50')).toBeVisible();
		await vi.waitFor(() => expect(status()).toBe('The AI is writing…'));
		send(says('Quiet month.'));
		// The figure is said too: the sentence may not name it.
		const whole = /^Spending · December 2026, €1,420\.50 41 transactions\. Quiet month\.$/;
		await vi.waitFor(() => expect(status()).toMatch(whole));
		// Marked for a program too, the app's own figures aside (EU AI Act, article 50(2)).
		const marked = [...document.querySelectorAll('[data-ai-generated=true]')];
		expect(marked.map((each) => each.textContent)).toEqual([
			'Quiet month.',
			expect.stringMatching(whole)
		]);
		await expect
			.element(page.getByRole('link', { name: 'See the transactions' }))
			.toHaveAttribute('href', card.card.href);
	});

	it('writes what a bank or a shop wrote as text, never as HTML', async () => {
		await show();
		await bubble().click();
		await ask('Who?');
		const label = '<img src=x onerror=alert(1)>';
		await vi.waitFor(() =>
			send({ answer: { kind: 'text', segments: [{ kind: 'label', text: label }] } })
		);
		await vi.waitFor(() =>
			expect(document.querySelector('[data-assistant-sentence]')!.textContent).toContain(label)
		);
		expect(document.querySelector('[data-assistant] img')).toBeNull();
	});

	it('sends nothing empty, and no more than the server reads', async () => {
		await show();
		await bubble().click();
		await expect.element(page.getByRole('button', { name: 'Send' })).toBeDisabled();
		await field().fill('   ');
		await userEvent.keyboard('{Enter}');
		await expect.element(field()).toHaveAttribute('maxlength', String(QUESTION_MAX_CHARS));
		expect(posts).toEqual([]);
	});

	it('the button that sends stops the answer, and what comes after is dropped', async () => {
		await show();
		await bubble().click();
		await ask('Why?');
		await page.getByRole('button', { name: 'Stop' }).click();
		await expect.element(page.getByText('Answer stopped.').first()).toBeVisible();
		expect(posts[0].signal.aborted).toBe(true);
		await expect.element(page.getByRole('button', { name: 'Send' })).toBeInTheDocument();
	});

	it('stopping sends nothing of what was typed meanwhile', async () => {
		await show();
		await bubble().click();
		await ask('Why?');
		await field().fill('And then');
		await page.getByRole('button', { name: 'Stop' }).click();
		await expect.element(page.getByText('Answer stopped.').first()).toBeVisible();
		expect(posts).toHaveLength(1);
		await expect.element(field()).toHaveValue('And then');
	});

	it('a question from the search waits in the field while another is answered', async () => {
		const { openWith } = await show();
		await bubble().click();
		await ask('Why?');
		await openWith('And when?');
		await expect.element(field()).toHaveValue('And when?');
		expect(posts).toHaveLength(1);
		// Closing the window does not lose it.
		await userEvent.keyboard('{Escape}');
		await bubble().click();
		await expect.element(field()).toHaveValue('And when?');
	});

	it('a suggestion leaves what is being typed', async () => {
		await show();
		await bubble().click();
		await field().fill('My own');
		await page.getByRole('button', { name: 'Which budgets need watching?' }).click();
		await vi.waitFor(() => expect(posts).toHaveLength(1));
		await expect.element(field()).toHaveValue('My own');
	});

	it('the focus stays in the window when the button pressed leaves it', async () => {
		await show();
		await bubble().click();
		await page.getByRole('button', { name: 'Which budgets need watching?' }).click();
		await expect.element(field()).toHaveFocus();
		await vi.waitFor(() => send(card, says('Quiet.')));
		const next = () => document.querySelector<HTMLElement>('[data-assistant-turn] button.next');
		await vi.waitFor(() => expect(next()).not.toBeNull());
		await userEvent.click(next()!);
		await expect.element(field()).toHaveFocus();
		await vi.waitFor(() => expect(posts).toHaveLength(2));
		await vi.waitFor(() => send({ answer: { kind: 'failed', code: 'unreachable' } }));
		await page.getByRole('button', { name: 'Retry' }).click();
		await vi.waitFor(() => expect(posts).toHaveLength(3));
		await expect.element(field()).toHaveFocus();
	});

	it('the button pressed to send or to stop keeps the focus once it has nothing left to do', async () => {
		await show();
		await bubble().click();
		const send_ = () => page.getByRole('button', { name: 'Send' });
		await field().fill('Why?');
		await send_().click();
		await vi.waitFor(() => send(card, says('Rent.')));
		await expect.element(send_()).toBeDisabled();
		// The browser takes the focus from a `disabled` element as it draws the next frame.
		await new Promise((resolve) => setTimeout(resolve, 100));
		await expect.element(send_()).toHaveFocus();
		await send_().click({ force: true });
		expect(posts).toHaveLength(1);
		// « New conversation » goes with the conversation, and the field takes over.
		await page.getByRole('button', { name: 'New conversation' }).click();
		await expect.element(field()).toHaveFocus();
	});

	it('stopped, or its sentence withheld with no figure to show, it can be asked again', async () => {
		await show();
		await bubble().click();
		await ask('Why?');
		await page.getByRole('button', { name: 'Stop' }).click();
		await page.getByRole('button', { name: 'Retry' }).click();
		await vi.waitFor(() => expect(posts).toHaveLength(2));
		await vi.waitFor(() => send({ answer: { kind: 'withheld' } }));
		await page.getByRole('button', { name: 'Retry' }).click();
		await vi.waitFor(() => expect(posts).toHaveLength(3));
		// With its figures, the question is answered.
		await vi.waitFor(() => send(card, { answer: { kind: 'withheld' } }));
		await expect.element(page.getByText(/AI sentence hidden/).first()).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
	});

	it('a failure says why, and the question goes again in its place', async () => {
		await show();
		await bubble().click();
		await ask('Why?');
		await vi.waitFor(() => send({ answer: { kind: 'failed', code: 'unreachable' } }));
		await expect.element(page.getByText(/The AI does not answer/).first()).toBeVisible();
		await page.getByRole('button', { name: 'Retry' }).click();
		await vi.waitFor(() => expect(posts).toHaveLength(2));
		expect(document.querySelectorAll('[data-assistant-turn]')).toHaveLength(1);
	});

	it('offers two more questions, and never one already asked', async () => {
		await show();
		await bubble().click();
		await answered('Where does the money go this month?', 'Mostly rent.');
		const offered = [...document.querySelectorAll('[data-assistant-turn] button.next')].map(
			(each) => each.textContent!.trim()
		);
		expect(offered).toHaveLength(2);
		expect(offered).not.toContain('Where does the money go this month?');
	});
});

describe('the conversation', () => {
	it('is still there when the window opens again, quiet and still', async () => {
		await show();
		await bubble().click();
		await answered('Why?', 'Rent.');
		await userEvent.keyboard('{Escape}');
		await bubble().click();
		await expect.element(page.getByRole('heading', { name: 'Why?' })).toBeVisible();
		expect(status()).toBe('');
		expect(document.querySelector('[data-assistant-turn].arrives')).toBeNull();
	});

	it('starts afresh, and the first answer after that is said and drawn like any other', async () => {
		await show();
		await bubble().click();
		await answered('Why?', 'Rent.');
		await answered('When?', 'In May.');
		await userEvent.keyboard('{Escape}');
		await bubble().click();
		await page.getByRole('button', { name: 'New conversation' }).click();
		await expect.element(page.getByText('A question about these accounts?')).toBeVisible();
		await answered('Who?', 'The bank.');
		expect(status()).toMatch(/The bank\.$/);
		expect(document.querySelector('[data-assistant-turn].arrives')).not.toBeNull();
	});
});

describe('an AI that runs elsewhere', () => {
	const accept = () => page.getByRole('button', { name: 'Accept' });
	it('names it, and sends nothing before the member agrees', async () => {
		const { component } = await show(REMOTE);
		await (component as unknown as Assistant).openWith('Why?');
		await expect.element(page.getByText('Send the questions to ai.example.com?')).toBeVisible();
		await expect.element(field()).not.toBeInTheDocument();
		expect(posts).toEqual([]);
	});

	it('agreed to, it asks the question that waited', async () => {
		const { component, rerender } = await show(REMOTE);
		await (component as unknown as Assistant).openWith('Why?');
		nav.onreread = () => rerender({ access: { state: 'on', host: 'ai.example.com' } });
		await accept().click();
		await vi.waitFor(() => expect(choices).toEqual([{ use: 'on', host: 'ai.example.com' }]));
		expect(nav.reread).toEqual(['app:assistant']);
		await vi.waitFor(() => expect(posts).toMatchObject([{ question: 'Why?' }]));
	});

	it('agreed to with nothing waiting, the field is ready', async () => {
		const { rerender } = await show(REMOTE);
		await bubble().click();
		await expect.element(page.getByText('Transactions and bills: dates, amounts')).toBeVisible();
		nav.onreread = () => rerender({ access: { state: 'on', host: 'ai.example.com' } });
		await accept().click();
		await expect.element(field()).toHaveFocus();
		expect(posts).toEqual([]);
	});

	it('asked for in the middle of a conversation, it keeps the question and sends none before it', async () => {
		const { rerender, conversation } = await show();
		await bubble().click();
		await answered('Why?', 'Rent.');
		streams.at(-1)!.close();
		await vi.waitFor(() => expect(conversation.working).toBe(false));
		await ask('When?');
		await vi.waitFor(() => send({ answer: { kind: 'ask', host: 'ai.example.com' } }));
		streams.at(-1)!.close();
		await vi.waitFor(() => expect(conversation.turns).toHaveLength(1));
		await rerender({ access: REMOTE });
		await expect.element(column()).toHaveFocus();
		nav.onreread = () => rerender({ access: { state: 'on', host: 'ai.example.com' } });
		await accept().click();
		await vi.waitFor(() =>
			expect(posts.map(({ question }) => question)).toEqual(['Why?', 'When?', 'When?'])
		);
		expect(posts.at(-1)!.history).toBeUndefined();
	});

	it('refused, it closes and asks nothing', async () => {
		await show(REMOTE);
		await bubble().click();
		await page.getByRole('button', { name: 'Decline' }).click();
		await expect.element(column()).not.toBeInTheDocument();
		expect(choices).toEqual([{ use: 'off', host: 'ai.example.com' }]);
	});

	it('says that a choice was not kept, and stays', async () => {
		keeps = 409;
		await show(REMOTE);
		await bubble().click();
		await accept().click();
		await expect.element(page.getByRole('alert')).toHaveTextContent('Choice not saved.');
		expect(document.querySelector('[data-assistant]')!.contains(document.activeElement)).toBe(true);
		expect(posts).toEqual([]);
	});
});

describe('room', () => {
	it.each([320, 390, 1280])('nothing sticks out at %d px, with a long word', async (width) => {
		await page.viewport(width, 800);
		await show();
		await bubble().click();
		await answered('x'.repeat(200), 'y'.repeat(200));
		const box = document.querySelector<HTMLElement>('[data-assistant]')!;
		await Promise.all(box.getAnimations().map(({ finished }) => finished));
		const log = box.querySelector<HTMLElement>('.log')!;
		expect(log.scrollWidth).toBeLessThanOrEqual(log.clientWidth);
		for (const button of box.querySelectorAll('button')) {
			const { left, right } = button.getBoundingClientRect();
			expect(left).toBeGreaterThanOrEqual(box.getBoundingClientRect().left - 1);
			expect(right).toBeLessThanOrEqual(width);
		}
	});
});
