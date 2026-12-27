import { page, userEvent } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import DayPicker from './DayPicker.svelte';

const props = {
	value: '2027-03-27',
	minIso: '2026-12-28',
	maxIso: '2027-12-27',
	todayIso: '2026-12-27',
	label: 'Another date',
	gridLabel: 'Last day calendar',
	chosenLabel: 'last day',
	sayChosen: ({ date }: { date: string }) => `Last day: ${date}.`
};

const day = (iso: string) => {
	const cell = document.querySelector<HTMLElement>(
		`[data-bits-day][data-value="${iso}"]:not([data-outside-month])`
	);
	if (!cell) throw new Error(`${iso} is not on screen`);
	return cell;
};
const trigger = () => page.getByRole('button', { name: /^Another date/ });

describe('DayPicker', () => {
	it.each([
		['earlier', '2027-03-09'],
		['later', '2027-03-30']
	])('takes a day %s than the one chosen, closes, and gives the focus back', async (_, iso) => {
		await render(DayPicker, props);
		await trigger().click();
		day(iso).click();
		await expect.element(trigger()).toHaveAttribute('aria-expanded', 'false');
		await expect.element(trigger()).toHaveFocus();
		await expect
			.element(trigger())
			.toMatchTextContent(new RegExp(`^\\s*${Number(iso.slice(-2))}\\s`));
	});

	it('keeps the day when it is tapped again, then takes another', async () => {
		await render(DayPicker, props);
		await trigger().click();
		day('2027-03-27').click();
		await expect.element(trigger()).toMatchTextContent(/^\s*27\s/);
		await trigger().click();
		day('2027-03-10').click();
		await expect.element(trigger()).toMatchTextContent(/^\s*10\s/);
	});

	it('refuses a day past the last one allowed', async () => {
		await render(DayPicker, { ...props, value: '2027-12-20', open: true });
		day('2027-12-28').click();
		await expect.element(trigger()).toHaveAttribute('aria-expanded', 'true');
		await expect.element(trigger()).toMatchTextContent(/^\s*20\s/);
	});

	it('is worked by keyboard alone', async () => {
		await render(DayPicker, { ...props, open: true });
		day('2027-03-27').focus();
		await userEvent.keyboard('{ArrowRight}{Enter}');
		await expect.element(trigger()).toMatchTextContent(/^\s*28\s/);
	});

	it.each([320, 390])('fits at %i, with targets of 24 px at least', async (width) => {
		await page.viewport(width, 844);
		// The room a phone dialog leaves: 16 px of margin and 24 of padding on each side.
		const { container } = await render(DayPicker, { ...props, open: true });
		container.style.width = `${width - 80}px`;
		await expect.poll(() => container.scrollWidth).toBeLessThanOrEqual(width - 80);
		expect(day('2027-03-27').getBoundingClientRect().width).toBeGreaterThanOrEqual(
			width === 390 ? 44 : 24
		);
	});
});
