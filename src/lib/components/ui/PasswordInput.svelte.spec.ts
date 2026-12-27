import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import * as m from '$lib/paraglide/messages';
import PasswordInput from './PasswordInput.svelte';
import '../../../routes/layout.css';

const settled = () => Promise.all(document.getAnimations().map((a) => a.finished));

describe('PasswordInput', () => {
	it('shows what is typed, and strikes the eye through in one short stroke', async () => {
		const { container } = await render(PasswordInput, { name: 'password' });
		const input = container.querySelector('input')!;
		// The shared glyph carries the stroke: separates it from an eye drawn here by hand.
		expect(container.querySelector('[data-icon="eye"] [data-stroke]')).not.toBeNull();
		const stroke = () =>
			parseFloat(getComputedStyle(container.querySelector('[data-stroke]')!).strokeDashoffset);
		// Above 1 the stroke has left the eye entirely; at 1 its round cap would still show as a dot.
		expect(stroke()).toBeGreaterThan(1);

		await page.getByRole('button', { name: m.settings_password_show_aria() }).click();
		const drawing = document
			.getAnimations()
			.find((a) => (a as CSSTransition).transitionProperty === 'stroke-dashoffset');
		expect(drawing!.effect!.getComputedTiming().endTime).toBeLessThanOrEqual(200);
		await settled();
		expect(input.type).toBe('text');
		expect(stroke()).toBe(0);

		await page.getByRole('button', { name: m.settings_password_hide_aria() }).click();
		await settled();
		expect(input.type).toBe('password');
		expect(stroke()).toBeGreaterThan(1);
	});
});
