import { page, userEvent } from 'vitest/browser';
import { createRawSnippet } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Modal from './Modal.svelte';
import '../../routes/layout.css';

function bodySnippet() {
	return createRawSnippet(() => ({
		render: () => '<button type="button">Inside</button>'
	}));
}

describe('Modal.svelte', () => {
	it('renders the close button with the expected accessible name', async () => {
		await render(Modal, { open: true, title: 'Titre', onClose: vi.fn(), children: bodySnippet() });

		await expect.element(page.getByRole('button', { name: 'Fermer' })).toBeInTheDocument();
	});

	it('calls onClose when the close button is clicked', async () => {
		const onClose = vi.fn();
		await render(Modal, { open: true, title: 'Titre', onClose, children: bodySnippet() });

		await userEvent.click(page.getByRole('button', { name: 'Fermer' }));

		expect(onClose).toHaveBeenCalledTimes(1);
	});

	// A page's `space-y-*` puts a bottom margin on every child but the last, the backdrop included,
	// and left a strip of page uncovered under it. Separates « covers the window » from « stops short ».
	it('covers the whole window inside a page that spaces its children', async () => {
		const { container } = await render(Modal, {
			open: true,
			title: 'Titre',
			onClose: vi.fn(),
			children: bodySnippet()
		});
		container.className = 'space-y-6';
		container.append(document.createElement('p'));
		const backdrop = container.querySelector('[role="presentation"]')!;
		await expect.poll(() => backdrop.getBoundingClientRect().bottom).toBe(window.innerHeight);
		expect(backdrop.getBoundingClientRect().top).toBe(0);
	});

	it('calls onClose on Escape', async () => {
		const onClose = vi.fn();
		await render(Modal, { open: true, title: 'Titre', onClose, children: bodySnippet() });

		await userEvent.keyboard('{Escape}');

		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it('stays open on Escape and on the backdrop when only its buttons may close it', async () => {
		const onClose = vi.fn();
		await render(Modal, {
			open: true,
			title: 'Titre',
			stayOpen: true,
			onClose,
			children: bodySnippet()
		});

		await userEvent.keyboard('{Escape}');
		(page.getByRole('dialog').element().parentElement as HTMLElement).click();
		expect(onClose).not.toHaveBeenCalled();

		// No cross either: one stray press on it would lose what the dialog shows once (#1411).
		expect(page.getByRole('button', { name: 'Fermer' }).elements()).toHaveLength(0);
	});

	it('moves focus inside the dialog when opened', async () => {
		await render(Modal, { open: true, title: 'Titre', onClose: vi.fn(), children: bodySnippet() });

		const closeButton = page.getByRole('button', { name: 'Fermer' }).element();
		expect(document.activeElement).toBe(closeButton);
	});

	it.each([
		[false, 'button'],
		[true, 'password']
	])('opens in its field only when asked: %s', async (startInField, type) => {
		await render(Modal, {
			open: true,
			title: 'Titre',
			variant: 'compact',
			startInField,
			onClose: vi.fn(),
			children: createRawSnippet(() => ({ render: () => '<input type="password" />' }))
		});

		await expect.poll(() => (document.activeElement as HTMLInputElement).type).toBe(type);
	});

	it('traps Tab focus within the dialog', async () => {
		await render(Modal, { open: true, title: 'Titre', onClose: vi.fn(), children: bodySnippet() });

		const closeButton = page.getByRole('button', { name: 'Fermer' }).element() as HTMLElement;
		const insideButton = page.getByRole('button', { name: 'Inside' }).element() as HTMLElement;

		insideButton.focus();
		expect(document.activeElement).toBe(insideButton);

		await userEvent.tab();
		expect(document.activeElement).toBe(closeButton);
	});

	it('traps Shift+Tab focus within the dialog (reverse direction)', async () => {
		await render(Modal, { open: true, title: 'Titre', onClose: vi.fn(), children: bodySnippet() });

		const closeButton = page.getByRole('button', { name: 'Fermer' }).element() as HTMLElement;
		const insideButton = page.getByRole('button', { name: 'Inside' }).element() as HTMLElement;

		// The close button is the first focusable element on open; Shift+Tab from there must
		// wrap around to the last focusable element (Inside) instead of leaving the dialog.
		expect(document.activeElement).toBe(closeButton);

		await userEvent.tab({ shift: true });
		expect(document.activeElement).toBe(insideButton);
	});

	it('restores focus to the triggering element after closing', async () => {
		const trigger = document.createElement('button');
		trigger.textContent = 'Open modal';
		document.body.appendChild(trigger);
		trigger.focus();
		expect(document.activeElement).toBe(trigger);

		const { rerender } = await render(Modal, {
			open: false,
			title: 'Titre',
			onClose: vi.fn(),
			children: bodySnippet()
		});

		await rerender({ open: true, title: 'Titre', onClose: vi.fn(), children: bodySnippet() });
		const closeButton = page.getByRole('button', { name: 'Fermer' }).element() as HTMLElement;
		expect(document.activeElement).toBe(closeButton);

		await rerender({ open: false, title: 'Titre', onClose: vi.fn(), children: bodySnippet() });
		expect(document.activeElement).toBe(trigger);

		trigger.remove();
	});
});

// A window that is read and closed keeps its title and its cross on a phone, where a form shows
// « Cancel » beside its submit button instead.
describe('Modal.svelte: a window to read', () => {
	it.each([320, 390, 1280])(
		'has its title on the left and its cross on the right at %i',
		async (width) => {
			await page.viewport(width, 800);
			const onClose = vi.fn();
			await render(Modal, {
				open: true,
				title: 'Un objectif dont le nom passe sur deux lignes au moins sur un téléphone',
				variant: 'reading',
				onClose,
				children: bodySnippet()
			});
			const box = (element: Element) => element.getBoundingClientRect();
			const dialog = box(page.getByRole('dialog').element());
			const cross = page.getByRole('button', { name: 'Fermer la fenêtre' });
			await expect.poll(() => box(cross.element()).width).toBeGreaterThanOrEqual(44);
			const title = box(page.getByRole('heading').element());
			expect(box(cross.element()).left).toBeGreaterThanOrEqual(title.right);
			const glyph = box(cross.element().querySelector('svg')!);
			if (width < 1024) expect(Math.round(dialog.right - glyph.right)).toBe(24);
			expect(title.left - dialog.left).toBeLessThanOrEqual(25);
			// The borderless panel of the other phone dialogs, not the default one.
			expect(getComputedStyle(page.getByRole('dialog').element()).borderTopWidth).toBe(
				width < 1024 ? '0px' : '1px'
			);

			await userEvent.click(cross);
			expect(onClose).toHaveBeenCalledTimes(1);
		}
	);
});

describe('Modal.svelte: a body taller than the window (#1457)', () => {
	for (const variant of ['default', 'compact', 'reading'] as const) {
		it(`keeps its last control reachable by scrolling inside the dialog (${variant})`, async () => {
			// SEPARATES « the dialog is capped to the window and scrolls » FROM « it grows past the
			// window », where the submit button sits below the fold with nothing that scrolls to it.
			await page.viewport(1280, 600);
			await render(Modal, {
				open: true,
				title: 'Titre',
				variant,
				onClose: vi.fn(),
				children: createRawSnippet(() => ({
					render: () =>
						'<div><div style="height: 1200px"></div><button type="button">Last</button></div>'
				}))
			});
			const dialog = page.getByRole('dialog').element() as HTMLElement;
			const last = page.getByRole('button', { name: 'Last' }).element() as HTMLElement;
			expect(dialog.getBoundingClientRect().bottom).toBeLessThanOrEqual(window.innerHeight);
			last.scrollIntoView();
			const box = last.getBoundingClientRect();
			expect(box.bottom).toBeLessThanOrEqual(window.innerHeight);
			expect(box.top).toBeGreaterThanOrEqual(0);
		});
	}
});
