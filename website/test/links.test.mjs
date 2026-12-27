import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findBrokenLinks } from '../src/lib/links.mjs';

const check = (html) =>
	findBrokenLinks(
		new Map([
			['/bp/', html],
			['/bp/rules/', '<h2 id="limits">Limits</h2>']
		]),
		(address) => address === '/bp/shot.png',
		(path) => path === 'SECURITY.md'
	);

test('links that lead somewhere pass', () => {
	const urls = [
		'/bp/rules/',
		'/bp/rules/#limits',
		'/bp/#_top',
		'/bp/shot.png',
		'https://example.org/x'
	];
	urls.push('https://github.com/NonoHM/budgetpilot/blob/main/SECURITY.md#x');
	assert.deepEqual(check(urls.map((url) => `<a class="x" href="${url}">x</a>`).join('')), []);
});

test('a missing page, anchor, asset or repository file is reported', () => {
	const urls = ['/bp/gone/', '/bp/rules/#gone', '/bp/gone.png', '/rules/'];
	urls.push('https://github.com/NonoHM/budgetpilot/blob/main/GONE.md');
	assert.deepEqual(
		check(urls.map((url) => `<a href="${url}">x</a>`).join('')),
		urls.map((url) => `/bp/ -> ${url}`)
	);
});
