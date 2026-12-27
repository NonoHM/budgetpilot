import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page, userEvent } from 'vitest/browser';
import '../../routes/layout.css';
import Button from './Button.svelte';
import CopyButton from './ui/CopyButton.svelte';
import * as m from '$lib/paraglide/messages';

const save = createRawSnippet(() => ({ render: () => '<span>Save</span>' }));
const widthOf = () => page.getByRole('button').element().getBoundingClientRect().width;

afterEach(() => vi.restoreAllMocks());

describe('Button, once the server has answered', () => {
	it('says it is done with a drawn check, at the same width all along', async () => {
		const props = { children: save, doneLabel: 'Saved' };
		const screen = await render(Button, props);
		await expect.element(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
		const resting = widthOf();

		await screen.rerender({ ...props, loading: true });
		expect(widthOf()).toBe(resting);

		await screen.rerender({ ...props, loading: false, done: true });
		await expect.element(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();
		expect(widthOf()).toBe(resting);
		const path = document.querySelector('button svg[data-icon="check"] path')!;
		expect(getComputedStyle(path).animationName).toBe('bp-draw');
	});

	// The save made the form clean again, so its caller disables the button in the same breath.
	it('stays readable, and still refuses the press, when its caller disables it', async () => {
		const onclick = vi.fn();
		await render(Button, {
			children: save,
			doneLabel: 'Saved',
			done: true,
			disabled: true,
			onclick
		});
		const button = page.getByRole('button').element() as HTMLButtonElement;
		expect(getComputedStyle(button).opacity).toBe('1');
		expect(button.getAttribute('aria-disabled')).toBe('true');
		button.click();
		expect(onclick).not.toHaveBeenCalled();
	});

	it('tells a screen reader, from a region that was there before', async () => {
		const props = { children: save, doneLabel: 'Saved' };
		const screen = await render(Button, props);
		const live = document.querySelector('[aria-live="polite"]')!;
		expect(live.textContent).toBe('');
		await screen.rerender({ ...props, done: true });
		expect(document.querySelector('[aria-live="polite"]')).toBe(live);
		expect(live.textContent).toBe('Saved');
	});

	it('adds nothing for a caller that never asks for it', async () => {
		await render(Button, { children: save });
		expect(document.querySelector('[aria-live]')).toBeNull();
	});
});

describe('CopyButton', () => {
	it('copies the value, then answers', async () => {
		const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
		await render(CopyButton, { value: 'https://example.test/invite' });
		await userEvent.click(page.getByRole('button', { name: m.common_copy() }));
		expect(write).toHaveBeenCalledWith('https://example.test/invite');
		await expect.element(page.getByRole('button', { name: m.common_copied() })).toBeVisible();
	});

	it('claims nothing when the browser refuses', async () => {
		vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
		vi.spyOn(document, 'execCommand').mockReturnValue(false);
		await render(CopyButton, { value: 'x' });
		await userEvent.click(page.getByRole('button', { name: m.common_copy() }));
		await new Promise((done) => setTimeout(done, 50));
		// Read once, not polled: a wrong « Copied » would be gone again before the poll gave up.
		expect(document.querySelector('[aria-live="polite"]')!.textContent).toBe('');
	});

	it('keeps its name as an icon and answers through the live region', async () => {
		vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
		await render(CopyButton, { value: 'x', iconOnly: true, label: 'Copy password' });
		const button = page.getByRole('button', { name: 'Copy password' });
		expect(button.element().querySelector('[data-icon="copy"]')).not.toBeNull();
		await userEvent.click(button);
		await expect.poll(() => button.element().querySelector('[data-icon="check"]')).not.toBeNull();
		expect(document.querySelector('[aria-live="polite"]')!.textContent).toBe(m.common_copied());
	});
});
