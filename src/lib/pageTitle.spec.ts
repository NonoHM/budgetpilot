import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pageShell, pageTitle } from './styles';

// #1295: the app screens titled themselves four ways (text-xl or text-2xl, semibold or bold,
// tracking tight or normal) and wrapped themselves in a `main` spelled slightly differently each
// time. Every app screen's <h1> now takes `pageTitle`, and its <main> takes `pageShell`. The sign-in
// screens and the import wizard have their own centred layouts and are out of scope.
const SCREENS = [
	'admin',
	'admin/settings/[[category=adminSettings]]',
	'budgets',
	'categories',
	'imports',
	'imports/bank-connections',
	'net-worth',
	'reports',
	'rules',
	'settings',
	'settings/exchange-rates',
	'settings/exchange-rates/typed',
	'transactions',
	'upcoming-bills'
].map((route) => `src/routes/${route}/+page.svelte`);

// The two admin tabs share one header, which holds their title.
const ADMIN_HEADER = 'src/lib/components/admin/AdminHeader.svelte';
const titleFile = (file: string) =>
	readFileSync(file, 'utf8').includes('<AdminHeader') ? ADMIN_HEADER : file;
const TITLES = [...new Set(SCREENS.map(titleFile))];

describe('every app screen shares one title and one shell (#1295)', () => {
	it('reads every screen and finds a title in each', () => {
		for (const file of TITLES) expect(readFileSync(file, 'utf8')).toMatch(/<h1\b/);
	});

	it('titles each screen with class={pageTitle}', () => {
		const off = TITLES.flatMap((file) =>
			[...readFileSync(file, 'utf8').matchAll(/<h1\b[^>]*>/g)]
				.filter((m) => !/^<h1\s+class=\{pageTitle\}>$/.test(m[0]))
				.map((m) => `${file}: ${m[0]}`)
		);
		expect(off).toEqual([]);
	});

	it('opens each screen with <main class={pageShell}>', () => {
		const off = SCREENS.filter(
			(file) => !/<main\s+class=\{pageShell\}>/.test(readFileSync(file, 'utf8'))
		);
		expect(off).toEqual([]);
	});

	it('sets the title at 24 px bold in the heading face and the shell on the page background', () => {
		expect(pageTitle.split(' ')).toEqual(
			expect.arrayContaining(['font-heading', 'text-2xl', 'font-bold'])
		);
		expect(pageShell.split(' ')).toEqual(expect.arrayContaining(['bg-zinc-50', 'px-4', 'py-8']));
	});
});
