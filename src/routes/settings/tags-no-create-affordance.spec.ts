import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// A tag is created only by typing its name on a transaction (tags design spec, 6.6 and 6.7): a
// « New tag » button in the settings would be the second taxonomy the design forbids. Read from the
// source, because the property is « which affordances exist ».
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const page = read('./tags/+page.svelte');

describe('the tags of the settings have no way to create one', () => {
	it('in no action of the route', () => {
		const server = read('./tags/+page.server.ts');
		// Calibration: this is the file that holds the actions.
		expect(server).toContain('deleteTag: async');
		expect(server).not.toMatch(/createTag:|resolveTagByName\(/);
	});

	it('in no form of the page, and no call to action where there is no tag yet', () => {
		expect(page).toContain('<EmptyState');
		expect(page).not.toMatch(/createTag|ctaLabel|onCtaClick|ctaHref/);
	});
});
