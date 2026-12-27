import { describe, expect, it } from 'vitest';
import { asksToAddTransaction } from '$lib/domain/addTransactionLink';
import { load } from './+page.server';

describe('/transactions/new, the installed app’s shortcut (#1191)', () => {
	it('sends the member to the dashboard, asking for the entry dialog', () => {
		let location = '';
		try {
			load({} as never);
		} catch (thrown) {
			const redirect = thrown as { status: number; location: string };
			expect(redirect.status).toBe(303);
			location = redirect.location;
		}
		const target = new URL(location, 'http://localhost');
		expect(target.pathname).toBe('/');
		expect(asksToAddTransaction(target)).toBe(true);
	});

	it.each(['/', '/?period=last-month', '/?add=', '/?add=budget'])('%s asks for nothing', (path) => {
		expect(asksToAddTransaction(new URL(path, 'http://localhost'))).toBe(false);
	});
});
