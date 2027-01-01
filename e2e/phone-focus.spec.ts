import { expect, test } from './fixtures';

// #1990: with Tab, one stop in three of the dashboard was under the phone's floating navigation
// (WCAG 2.4.11). Only a real page has both the bar and a page long enough to scroll.
test.use({ viewport: { width: 390, height: 844 } });

for (const path of ['/', '/transactions', '/settings']) {
	test(`Tab never stops under the phone's navigation bar on ${path}`, async ({ page }) => {
		await page.goto(path);
		const hidden: string[] = [];
		let below = 0;
		for (let stop = 0; stop < 45; stop++) {
			await page.keyboard.press('Tab');
			const seen = await page.evaluate(() => {
				const focused = document.activeElement as HTMLElement;
				const bar = document.querySelector('#app-nav-mobile-floating')!;
				if (focused === document.body || focused.closest('nav')) return null;
				const box = focused.getBoundingClientRect();
				return {
					under: box.top >= bar.getBoundingClientRect().top,
					scrolled: scrollY > 0,
					name: focused.innerText || focused.getAttribute('aria-label') || focused.tagName
				};
			});
			if (seen?.scrolled) below++;
			if (seen?.under) hidden.push(seen.name);
		}
		expect(below).toBeGreaterThan(0);
		expect(hidden).toEqual([]);
	});
}
