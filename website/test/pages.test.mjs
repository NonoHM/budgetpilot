import assert from 'node:assert/strict';
import { test } from 'node:test';
import { internalPages } from '../docs-map.mjs';
import { checkPagesAreListed, publishedPages, readPage, resolveLink } from '../src/lib/pages.mjs';

const all = ['README', ...publishedPages, ...internalPages].map((page) => `${page}.md`);

test('every page is published or internal, by decision', () => {
	checkPagesAreListed([
		...all,
		'audits/2026-08-21-interface-audit.md',
		'reference/standards/README.md'
	]);
	assert.throws(
		() => checkPagesAreListed([...all, 'using/new-page.md']),
		/using\/new-page\.md is not listed/
	);
	assert.throws(() => checkPagesAreListed(all.slice(0, -1)), /does not exist/);
});

test('the heading becomes the title and leaves the body', () => {
	const page = readPage('# The `admin` panel\n\nFor [administrators](./x.md)\nonly.\n\n## Next\n');
	assert.equal(page.title, 'The admin panel');
	assert.equal(page.description, 'For administrators only.');
	assert.equal(page.body, '\nFor [administrators](./x.md)\nonly.\n\n## Next\n');
	assert.throws(() => readPage('No heading\n'), /does not start with/);
});

test('a first block that is not prose gives no description', () => {
	assert.equal(readPage('# A\n\n## B\n').description, undefined);
	assert.equal(readPage('# A\n\n![shot](a.png)\n').description, undefined);
});

test('a link to a published page stays on the site', () => {
	assert.equal(
		resolveLink('./rules.md#limits', 'reference/README', '/budgetpilot'),
		'/budgetpilot/reference/rules/#limits'
	);
	assert.equal(resolveLink('../reference/README.md', 'using/tags', '/'), '/reference/');
	assert.equal(resolveLink('../README.md', 'using/README', '/budgetpilot'), '/budgetpilot/');
});

test('a link to anything else in the repository opens on GitHub', () => {
	const blob = 'https://github.com/NonoHM/budgetpilot/blob/main';
	assert.equal(resolveLink('../../SECURITY.md#x', 'reference/README'), `${blob}/SECURITY.md#x`);
	assert.equal(
		resolveLink('./asvs-deltas.md', 'reference/README'),
		`${blob}/docs/reference/asvs-deltas.md`
	);
});

test('an address or a same-page link is left alone', () => {
	for (const url of ['https://example.org', 'mailto:a@example.org', '#here', '/x']) {
		assert.equal(resolveLink(url, 'operations'), undefined);
	}
});
