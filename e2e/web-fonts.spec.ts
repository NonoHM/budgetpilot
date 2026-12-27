import { expect, test } from './fixtures';

// The built half of the embedded fonts: only a real response shows that SvelteKit announces the two
// files, that the CSP lets them in, and that no page asks a font host for them.
test('both fonts are preloaded, applied, and come from the app itself', async ({ page }) => {
	const hosts = new Set<string>();
	const fontFiles: string[] = [];
	page.on('request', (request) => {
		const url = new URL(request.url());
		if (url.protocol === 'data:') return;
		hosts.add(url.host);
		if (request.resourceType() === 'font') fontFiles.push(url.pathname);
	});

	const response = await page.goto('/');
	expect(response?.status()).toBe(200);
	const preloads = (await response!.text()).match(/<link[^>]*as="font"[^>]*>/g) ?? [];
	expect(preloads).toHaveLength(2);

	await page.evaluate(() => document.fonts.ready.then(() => undefined));
	const loaded = await page.evaluate(() =>
		[...document.fonts]
			.filter((face) => face.status === 'loaded' && !face.family.includes('Fallback'))
			.map((face) => face.family.replaceAll('"', ''))
			.sort()
	);
	expect(loaded).toEqual(['Bricolage Grotesque', 'Stack Sans Text']);
	// Twice each would mean the preload was wasted on a request the stylesheet repeats.
	expect(fontFiles).toHaveLength(2);
	expect([...hosts]).toEqual([new URL(page.url()).host]);
});
