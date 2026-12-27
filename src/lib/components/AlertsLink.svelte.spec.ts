import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import '../../routes/layout.css';
import AlertsLink from './AlertsLink.svelte';

const link = () => page.getByRole('link').element() as HTMLElement;
const drawn = () => link().querySelector('span[aria-hidden="true"]')?.textContent?.trim() ?? null;

/** #1458: the number is drawn for the eye and said in the link's name, the same in both forms. */
describe('AlertsLink', () => {
	it.each([
		[false, 0, 'Alertes', null],
		[true, 0, 'Alertes', null],
		[false, 1, 'Alertes, 1 non lue', '1'],
		[true, 9, 'Alertes, 9 non lues', '9'],
		[false, 10, 'Alertes, 10 non lues', '9+'],
		[true, 10, 'Alertes, 10 non lues', '9+']
	])('compact %s with %i new', async (compact, count, name, shown) => {
		await render(AlertsLink, { compact, count });
		await expect.element(page.getByRole('link', { name, exact: true })).toBeInTheDocument();
		expect([drawn(), link().getAttribute('href')]).toEqual([shown, '/alerts']);
	});

	it('is a 44 px target on a phone and tells the current page', async () => {
		await page.viewport(390, 844);
		await render(AlertsLink, { compact: true, count: 3, current: true });
		const { width, height } = link().getBoundingClientRect();
		expect([width, height, link().getAttribute('aria-current')]).toEqual([44, 44, 'page']);
	});

	it('keeps its icon in place when the column collapses', async () => {
		await page.viewport(1280, 800);
		const view = await render(AlertsLink, { compact: false, count: 3 });
		const x = () => link().querySelector('svg')!.getBoundingClientRect().x;
		const open = x();
		await view.rerender({ compact: true });
		expect(x()).toBe(open);
	});
});
