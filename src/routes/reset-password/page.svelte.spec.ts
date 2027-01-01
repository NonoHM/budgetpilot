import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import type { ActionData } from './$types';
import Page from './+page.svelte';

const EMAIL = 'paul@example.test';
const opens = { type: 'success', status: 200, data: '[{"email":1},"paul@example.test"]' };
const ends = { type: 'failure', status: 400, data: '[{"ended":1},true]' };

/** The links the page asked about, and the answers it gets in turn. */
function server(...answers: (object | Error)[]) {
	const asked: string[] = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (_url: string, init: { body: FormData }) => {
			asked.push(String(init.body.get('token')));
			const answer = answers.shift() ?? ends;
			if (answer instanceof Error) throw answer;
			return new Response(JSON.stringify(answer));
		})
	);
	return asked;
}
const open = (form: object | null = null) =>
	render(Page, { data: { passwordMinLength: 12 } as never, form: form as ActionData, params: {} });
/** A page opened from the mail: no `hashchange`, unlike an assignment to `location.hash`. */
const arriveWith = (token: string) => history.replaceState(null, '', `#${token}`);
const submit = () => page.getByRole('button', { name: m.reset_password_submit() });
const again = () => page.getByRole('link', { name: m.reset_password_new_link() });

afterEach(() => {
	vi.unstubAllGlobals();
	history.replaceState(null, '', location.pathname + location.search);
});

describe('/reset-password', () => {
	it('asks about the link in the address, then names the account', async () => {
		arriveWith('abc.def');
		const asked = server(opens);
		const { container } = await open();
		await expect.element(page.getByText(EMAIL)).toBeVisible();
		await expect.element(submit()).toBeEnabled();
		expect(asked).toEqual(['abc.def']);
		// Typed twice, as everywhere a password is changed.
		expect(container.querySelectorAll('input[autocomplete=new-password]')).toHaveLength(2);
		expect(container.querySelector<HTMLInputElement>('input[name=token]')?.value).toBe('abc.def');
		// What a password manager saves the password under.
		expect(container.querySelector<HTMLInputElement>('input[autocomplete=username]')?.value).toBe(
			EMAIL
		);
	});

	it('offers a new link at once when this one has ended', async () => {
		server(ends);
		await open();
		await expect.element(page.getByText(m.reset_password_ended())).toBeVisible();
		await expect.element(again()).toHaveAttribute('href', '/forgot-password');
		await expect.element(submit()).not.toBeInTheDocument();
	});

	it('tries again after no answer', async () => {
		server(new TypeError('offline'), opens);
		await open();
		await page.getByRole('button', { name: m.common_retry() }).click();
		await expect.element(submit()).toBeEnabled();
	});

	it('follows another link opened in the same tab', async () => {
		arriveWith('first');
		const asked = server(ends, opens);
		await open();
		await expect.element(again()).toBeVisible();
		location.hash = 'second';
		await expect.element(submit()).toBeEnabled();
		expect(asked).toEqual(['first', 'second']);
	});

	it('keeps the form under a refused password', async () => {
		server(opens);
		await open({ error: m.password_error_common() });
		await expect.element(page.getByText(m.password_error_common())).toBeVisible();
		await expect.element(submit()).toBeEnabled();
	});
});
