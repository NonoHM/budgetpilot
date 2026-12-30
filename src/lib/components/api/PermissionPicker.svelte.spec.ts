import { page, userEvent } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../../routes/layout.css';
import {
	accessLevelsOf,
	API_SCOPES,
	API_SUBJECT_FAMILIES,
	DEFAULT_API_SCOPES,
	type ApiFamily
} from '$lib/domain/accessTokens';
import * as m from '$lib/paraglide/messages';
import { FAMILY_LABEL, levelLabel, permissionLines, SUBJECT_LABEL } from './permissionText';
import PermissionPicker from './PermissionPicker.svelte';

const posted = (container: Element) =>
	[...container.querySelectorAll<HTMLInputElement>('input[name="scope"]')].map((el) => el.value);
const family = (name: ApiFamily) =>
	page.getByRole('button', { name: new RegExp(`^${FAMILY_LABEL[name]()}`) });

describe('PermissionPicker.svelte', () => {
	it('starts folded, says what each family holds, and posts it', async () => {
		const { container } = await render(PermissionPicker, { scopes: [...DEFAULT_API_SCOPES] });
		const reads = m.api_reads({ what: m.api_scope_transactions().toLowerCase() });
		await expect.element(family('transactions')).toHaveAttribute('aria-expanded', 'false');
		await expect.element(family('transactions')).toMatchTextContent(reads);
		expect(posted(container)).toEqual([...DEFAULT_API_SCOPES]);
	});

	it('gives a subject one choice, from the keyboard, and keeps it once folded', async () => {
		const { container } = await render(PermissionPicker, { scopes: [...DEFAULT_API_SCOPES] });
		await userEvent.click(family('budgets'));
		const goals = m.api_scope_goals();
		const choice = page.getByRole('combobox', { name: goals, exact: true });
		await expect.element(choice).toHaveTextContent(m.api_scope_none());
		(choice.element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');
		await expect.element(page.getByRole('option', { name: m.api_level_delete() })).toBeVisible();
		await userEvent.keyboard('{End}{Enter}');
		await expect.element(choice).toHaveTextContent(m.api_level_delete());

		await userEvent.click(family('accounts'));
		await expect.element(family('budgets')).toHaveAttribute('aria-expanded', 'false');
		await expect
			.element(family('budgets'))
			.toMatchTextContent(m.api_writes({ what: goals.toLowerCase() }));
		expect(posted(container)).toEqual([
			...DEFAULT_API_SCOPES.slice(0, 4),
			'goals:read',
			'goals:write',
			'goals:delete'
		]);
	});

	it('offers to skip the wait only with something to delete, and takes it back with it (#1804)', async () => {
		const { container } = await render(PermissionPicker, { scopes: [...DEFAULT_API_SCOPES] });
		const force = page.getByRole('checkbox', { name: m.api_force() });
		await expect.element(force).not.toBeInTheDocument();
		await userEvent.click(family('budgets'));
		const choice = page.getByRole('combobox', { name: m.api_scope_goals(), exact: true });
		(choice.element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}{End}{Enter}');
		await expect.element(force).not.toBeChecked();
		expect(posted(container)).not.toContain('deletions:force');
		await userEvent.click(force);
		expect(posted(container)).toContain('deletions:force');
		(choice.element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}{Home}{Enter}');
		await expect.element(force).not.toBeInTheDocument();
		expect(posted(container)).toEqual([...DEFAULT_API_SCOPES]);
	});

	it('offers only what can be read while the instance takes no change (#1738)', async () => {
		await render(PermissionPicker, { scopes: [], readOnly: true });
		await userEvent.click(family('transactions'));
		const choice = (name: string) => page.getByRole('combobox', { name, exact: true });
		await choice(m.api_scope_transactions()).click();
		await expect.element(page.getByRole('listbox')).toBeVisible();
		const labels = page
			.getByRole('option')
			.elements()
			.map((option) => option.textContent?.trim());
		expect(labels).toEqual([m.api_scope_none(), m.api_level_read()]);
		// A subject that can only be changed has nothing left to offer.
		expect(accessLevelsOf('categories')).not.toContain('read');
		expect(choice(m.api_scope_categories()).elements()).toEqual([]);
	});

	it('offers every permission there is, and no level that stands for none', async () => {
		await render(PermissionPicker, { scopes: [] });
		for (const name of Object.keys(API_SUBJECT_FAMILIES) as ApiFamily[]) {
			await userEvent.click(family(name));
			for (const subject of API_SUBJECT_FAMILIES[name]) {
				const choice = page.getByRole('combobox', {
					name: SUBJECT_LABEL[subject](),
					exact: true
				});
				await userEvent.click(choice);
				await expect.element(page.getByRole('listbox')).toBeVisible();
				const offered = page.getByRole('option').elements();
				expect(offered.map((el) => el.textContent?.trim())).toEqual(
					accessLevelsOf(subject).map((level) => levelLabel(subject, level))
				);
				await userEvent.keyboard('{Escape}');
				await expect.element(page.getByRole('listbox')).not.toBeInTheDocument();
			}
		}
	});
});

describe('permissionLines', () => {
	it('says « everything » only for all that is offered, and nothing for nothing', () => {
		const everything = m.api_everything();
		expect(permissionLines(API_SCOPES)).toEqual([
			m.api_reads({ what: everything }),
			m.api_writes({ what: everything }),
			m.api_deletes({ what: everything }),
			m.api_deletes_at_once()
		]);
		expect(permissionLines(API_SCOPES.slice(1))[0]).not.toBe(m.api_reads({ what: everything }));
		expect(permissionLines([])).toEqual([]);
		expect(permissionLines(['receipts:write'])).toEqual([
			m.api_writes({ what: m.api_scope_receipts().toLowerCase() })
		]);
	});
});
