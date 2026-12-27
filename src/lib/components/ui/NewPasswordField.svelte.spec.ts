import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import NewPasswordField from './NewPasswordField.svelte';
import '../../../routes/layout.css';

const props = { name: 'password', label: 'Password', minLength: 12, email: 'paul@example.test' };

describe('NewPasswordField', () => {
	it('says the minimum, then what is missing, then how strong the password is', async () => {
		const { container } = await render(NewPasswordField, props);
		const field = page.getByLabelText('Password', { exact: true });
		const bars = () => container.querySelector('[data-strength]')!.getAttribute('data-strength');
		const hint = page.elementLocator(container.querySelector('p')!);

		await expect.element(hint).toHaveTextContent(m.password_hint_min({ min: 12 }));
		expect(bars()).toBe('0');

		await field.fill('motdepass');
		await expect
			.element(hint)
			.toHaveTextContent(
				`${m.password_hint_left_many({ count: 3 })} ${m.password_strength_too_short()}`
			);

		await field.fill('motdepasse123');
		await expect
			.element(hint)
			.toHaveTextContent(`${m.password_hint_common()} ${m.password_strength_weak()}`);
		expect(bars()).toBe('1');

		await field.fill('voiture-rouge');
		await expect
			.element(hint)
			.toHaveTextContent(`${m.password_hint_words()} ${m.password_strength_fair()}`);
		expect(bars()).toBe('2');

		await field.fill('tarte jaune velo lundi');
		await expect.element(hint).toHaveTextContent(m.password_strength_strong());
		expect(bars()).toBe('3');

		await field.fill('é'.repeat(37));
		await expect
			.element(hint)
			.toHaveTextContent(`${m.password_hint_max()} ${m.password_strength_too_long()}`);
	});

	// Separates a rating said once from one said at every key.
	it('tells a screen reader once typing pauses, and describes the field by the visible line', async () => {
		const { container } = await render(NewPasswordField, props);
		const field = page.getByLabelText('Password', { exact: true });
		const status = container.querySelector('[role="status"]')!;
		await userEvent.type(field, 'mot');
		expect(status.textContent).toBe('');
		await expect
			.poll(() => status.textContent, { timeout: 3000 })
			.toBe(`${m.password_strength_too_short()}. ${m.password_hint_left_many({ count: 9 })}`);
		expect(container.querySelector('input')!.getAttribute('aria-describedby')).toBe(
			container.querySelector('p')!.id
		);
	});

	it('knows the address of the account', async () => {
		const { container } = await render(NewPasswordField, {
			...props,
			email: 'zorglubine@example.test'
		});
		await page.getByLabelText('Password', { exact: true }).fill('zorglubine12');
		await expect
			.element(page.elementLocator(container.querySelector('p')!))
			.toHaveTextContent(`${m.password_hint_personal()} ${m.password_strength_weak()}`);
	});
});
