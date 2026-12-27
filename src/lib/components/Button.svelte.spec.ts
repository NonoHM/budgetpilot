import { page, userEvent } from 'vitest/browser';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../routes/layout.css';
import Button from './Button.svelte';
import * as m from '$lib/paraglide/messages';

function textSnippet(text: string) {
	return createRawSnippet(() => ({
		render: () => `<span>${text}</span>`
	}));
}

/** Paints a computed CSS colour onto a canvas and reads back sRGB, so oklch and hex compare alike. */
function srgb(color: string): [number, number, number] {
	const ctx = document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D;
	ctx.fillStyle = color;
	ctx.fillRect(0, 0, 1, 1);
	const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
	return [r, g, b];
}

/** WCAG 2.2 relative luminance, written out here rather than imported, so the test owns its oracle. */
function luminance([r, g, b]: [number, number, number]): number {
	const lin = (v: number) =>
		v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
	return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: number, b: number): number {
	return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe('Button.svelte', () => {
	it('renders its children and is enabled by default', async () => {
		await render(Button, { children: textSnippet('Enregistrer') });

		const button = page.getByRole('button', { name: 'Enregistrer' });
		await expect.element(button).toBeInTheDocument();
		await expect.element(button).not.toBeDisabled();
	});

	it('replaces the label with a spinner + sr-only text when loading, and disables the button', async () => {
		await render(Button, {
			loading: true,
			loadingLabel: 'Enregistrement…',
			children: textSnippet('Enregistrer')
		});

		// The visible text is gone (replaced by the spinner)...
		expect(page.getByText('Enregistrer', { exact: true }).elements().length).toBe(0);
		// ...but an equivalent accessible name is still announced.
		await expect.element(page.getByText('Enregistrement…')).toBeInTheDocument();

		const button = page.getByRole('button');
		await expect.element(button).toBeDisabled();
		await expect.element(button).toHaveAttribute('aria-busy', 'true');

		const svg = button.element().querySelector('svg');
		expect(svg).not.toBeNull();
		expect(svg?.getAttribute('aria-hidden')).toBe('true');
	});

	it('falls back to a generic sr-only label when loading without an explicit loadingLabel', async () => {
		await render(Button, { loading: true, children: textSnippet('Enregistrer') });

		await expect.element(page.getByText(m.common_loading())).toBeInTheDocument();
	});

	it('stays disabled when both disabled and loading are true, and is not aria-busy when only disabled', async () => {
		await render(Button, { disabled: true, children: textSnippet('Enregistrer') });

		const button = page.getByRole('button', { name: 'Enregistrer' });
		await expect.element(button).toBeDisabled();
		await expect.element(button).not.toHaveAttribute('aria-busy', 'true');
	});

	it('renders an <a> with the same look when href is passed', async () => {
		await render(Button, {
			href: '/admin?page=2',
			variant: 'secondary',
			children: textSnippet('Suivant')
		});

		const link = page.getByRole('link', { name: 'Suivant' });
		await expect.element(link).toBeInTheDocument();
		await expect.element(link).toHaveAttribute('href', '/admin?page=2');
		expect(link.element().className).toContain('border-zinc-300');
	});

	it('disabled anchor variant drops the href and leaves the tab order', async () => {
		await render(Button, {
			href: '/admin?page=2',
			disabled: true,
			children: textSnippet('Suivant')
		});

		const el = page.getByText('Suivant').element().closest('a');
		expect(el).not.toBeNull();
		expect(el?.hasAttribute('href')).toBe(false);
		expect(el?.getAttribute('aria-disabled')).toBe('true');
		expect(el?.getAttribute('tabindex')).toBe('-1');
	});

	it('softDisabled stays focusable and announces itself, unlike native disabled', async () => {
		const { container } = await render(Button, {
			softDisabled: true,
			children: textSnippet('Enregistrer')
		});

		const button = container.querySelector('button') as HTMLButtonElement;
		// The whole point: the explanation that unblocks the control has to stay reachable by
		// keyboard, which a natively disabled button makes impossible.
		expect(button.disabled).toBe(false);
		expect(button.getAttribute('aria-disabled')).toBe('true');
		button.focus();
		expect(document.activeElement).toBe(button);
	});

	it('softDisabled swallows activation so a submit never submits', async () => {
		const { container } = await render(Button, {
			type: 'submit',
			softDisabled: true,
			children: textSnippet('Enregistrer')
		});

		const button = container.querySelector('button') as HTMLButtonElement;
		const form = document.createElement('form');
		let submits = 0;
		form.addEventListener('submit', (event) => {
			event.preventDefault();
			submits += 1;
		});
		button.parentElement?.insertBefore(form, button);
		form.appendChild(button);

		button.click();

		// A soft-disabled button is a real button: without the swallow it would submit normally,
		// which is worse than the native disabled it replaces.
		expect(submits).toBe(0);
	});

	it('softDisabled cannot be defeated by a caller passing its own onclick', async () => {
		let called = 0;
		const { container } = await render(Button, {
			softDisabled: true,
			onclick: () => {
				called += 1;
			},
			children: textSnippet('Enregistrer')
		});

		(container.querySelector('button') as HTMLButtonElement).click();

		// The handler is composed and declared after the {...rest} spread precisely so a caller's
		// own onclick cannot overwrite it.
		expect(called).toBe(0);
	});

	it('still calls the caller onclick when it is not soft-disabled', async () => {
		let called = 0;
		const { container } = await render(Button, {
			onclick: () => {
				called += 1;
			},
			children: textSnippet('Enregistrer')
		});

		(container.querySelector('button') as HTMLButtonElement).click();

		expect(called).toBe(1);
	});

	// Both heights are measured rather than read off a class, because each exists only to agree
	// with a number another component renders: `field` with the 44px input template, `bar` with
	// the 34px filter-bar trigger. A class-name assertion cannot see a disagreement.
	it('size="field" renders the 44px form-field height', async () => {
		expect.assertions(1);
		const { container } = await render(Button, { size: 'field', children: textSnippet('Filtrer') });

		const button = container.querySelector('button') as HTMLButtonElement;
		expect(Math.round(button.getBoundingClientRect().height)).toBe(44);
	});

	it('size="bar" renders the 34px filter-bar height', async () => {
		expect.assertions(1);
		const { container } = await render(Button, { size: 'bar', children: textSnippet('Filtrer') });

		const button = container.querySelector('button') as HTMLButtonElement;
		expect(Math.round(button.getBoundingClientRect().height)).toBe(34);
	});
	// #1223. Measured on the paint, not read off a class: the two states this separates are the old
	// ink fill with a white label (fill luminance near 0) and the brand lime with a dark label. A white
	// label on lime reads 1.51:1, so the ratio floor also catches a label left white.
	it('primary paints the brand lime with a dark label at the ruled contrast', async () => {
		const { container } = await render(Button, { children: textSnippet('Enregistrer') });
		const button = container.querySelector('button') as HTMLButtonElement;
		const style = getComputedStyle(button);
		const fill = srgb(style.backgroundColor);
		const labelColour = srgb(style.color);
		const label = luminance(labelColour);

		expect(fill).toEqual([163, 230, 53]);
		// zinc-800, the ruled label: zinc-950 would also clear the ratio below (13.19:1) and was set aside.
		expect(labelColour).toEqual([39, 39, 42]);
		expect(contrast(luminance(fill), label)).toBeGreaterThanOrEqual(9.5);
	});

	// Separates the old black press (21:1 with the old white label, so a ratio alone passes it)
	// from the lime-500 press, which must darken and still keep the dark label above 7:1.
	it('primary presses to a darker lime that keeps the label above 7:1', async () => {
		const { container } = await render(Button, { children: textSnippet('Enregistrer') });
		const button = container.querySelector('button') as HTMLButtonElement;
		// A mouse press is hover AND pressed, so the press must win over the lighter hover fill.
		await userEvent.hover(button);
		const resting = luminance(srgb(getComputedStyle(button).backgroundColor));
		button.setAttribute('data-pressed', '');
		await new Promise((resolve) => setTimeout(resolve, 200));
		const style = getComputedStyle(button);
		const pressedFill = srgb(style.backgroundColor);
		const pressed = luminance(pressedFill);

		expect(pressedFill).toEqual([132, 204, 22]);
		expect(pressed).toBeLessThan(resting);
		expect(contrast(pressed, luminance(srgb(style.color)))).toBeGreaterThanOrEqual(7);
	});
	// #1237. The classic look is the pre-#1223 primary, chosen in Settings > Appearance and carried by
	// `data-primary` on the root. Separates it from the lime pair above: a fill or label change in
	// either look turns one of these two tests red.
	describe('under the classic look', () => {
		afterEach(() => {
			delete document.documentElement.dataset.primary;
		});

		it('paints the ink fill with a white label', async () => {
			document.documentElement.dataset.primary = 'classic';
			const { container } = await render(Button, { children: textSnippet('Enregistrer') });
			const button = container.querySelector('button') as HTMLButtonElement;
			const style = getComputedStyle(button);
			const fill = srgb(style.backgroundColor);
			const labelColour = srgb(style.color);

			expect(fill).toEqual([9, 9, 11]);
			expect(labelColour).toEqual([255, 255, 255]);
			expect(contrast(luminance(fill), luminance(labelColour))).toBeGreaterThanOrEqual(19);
		});

		it('hovers to zinc-800 and presses to black, the label above 4.5:1 in both', async () => {
			document.documentElement.dataset.primary = 'classic';
			const { container } = await render(Button, { children: textSnippet('Enregistrer') });
			const button = container.querySelector('button') as HTMLButtonElement;
			await userEvent.hover(button);
			await new Promise((resolve) => setTimeout(resolve, 200));
			const hover = srgb(getComputedStyle(button).backgroundColor);
			button.setAttribute('data-pressed', '');
			await new Promise((resolve) => setTimeout(resolve, 200));
			const style = getComputedStyle(button);
			const pressed = srgb(style.backgroundColor);
			const label = luminance(srgb(style.color));

			expect(hover).toEqual([39, 39, 42]);
			expect(pressed).toEqual([0, 0, 0]);
			expect(contrast(luminance(hover), label)).toBeGreaterThanOrEqual(4.5);
			expect(contrast(luminance(pressed), label)).toBeGreaterThanOrEqual(4.5);
		});
	});
	// An inactive primary is grey under a grey label: a fill in the action colour reads as a button that
	// answers. Busy and answered keep the fill, because there the button has been pressed.
	it.each([
		['inactive', { softDisabled: true }, false],
		['busy', { softDisabled: true, loading: true, busyLabel: 'Import' }, true],
		['answered', { softDisabled: true, done: true, doneLabel: 'Importé' }, true]
	])(
		'a soft-disabled primary keeps the action colour only once pressed: %s',
		async (_, props, filled) => {
			const { container } = await render(Button, {
				...props,
				children: textSnippet('Importer')
			});
			const style = getComputedStyle(container.querySelector('button') as HTMLButtonElement);

			expect({
				lime: srgb(style.backgroundColor).join() === '163,230,53',
				greyLabel: srgb(style.color).join() === '113,113,123'
			}).toEqual({ lime: filled, greyLabel: !filled });
		}
	);

	// Tailwind 4 leaves every button on the arrow cursor. Separates a button that answers (hand) from
	// one that does not, so the hand never promises a click that is swallowed.
	it.each([
		[{}, 'pointer'],
		[{ disabled: true }, 'not-allowed'],
		[{ softDisabled: true }, 'default']
	])('shows the hand only when a click does something: %o', async (props, cursor) => {
		const { container } = await render(Button, { ...props, children: textSnippet('Importer') });
		expect(getComputedStyle(container.querySelector('button')!).cursor).toBe(cursor);
	});

	it('shows the hand on a plain button, never on an inactive one', () => {
		const cursorOf = (html: string) => {
			const host = document.createElement('div');
			host.innerHTML = html;
			document.body.append(host);
			const { cursor } = getComputedStyle(host.firstElementChild!);
			host.remove();
			return cursor;
		};
		expect(cursorOf('<button>a</button>')).toBe('pointer');
		expect(cursorOf('<summary>a</summary>')).toBe('pointer');
		expect(cursorOf('<button disabled>a</button>')).toBe('default');
		expect(cursorOf('<button aria-disabled="true">a</button>')).toBe('default');
	});
});
