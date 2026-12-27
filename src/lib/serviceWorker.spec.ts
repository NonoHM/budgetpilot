import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import kitConfig from '../../kit.config.js';

/** The service worker (#1734): what it does, and what it must never start to do (#1191). */

type Handler = (event: object) => void;
let handlers: Map<string, Handler>;
const showNotification = vi.fn(async () => {});
const openWindow = vi.fn(async () => {});
let pages: Array<{ url: string; focus: () => Promise<void> }>;

beforeEach(async () => {
	handlers = new Map();
	pages = [];
	vi.resetModules();
	vi.clearAllMocks();
	vi.stubGlobal('addEventListener', (name: string, handler: Handler) =>
		handlers.set(name, handler)
	);
	vi.stubGlobal('registration', { showNotification });
	vi.stubGlobal('clients', { matchAll: async () => pages, openWindow });
	vi.stubGlobal('skipWaiting', async () => {});
	await import('../service-worker');
});

async function fire(name: string, event: object): Promise<void> {
	const waited: Promise<unknown>[] = [];
	handlers.get(name)!({ ...event, waitUntil: (work: Promise<unknown>) => waited.push(work) });
	await Promise.all(waited);
	expect(waited).toHaveLength(1);
}
const push = (text: string | null) =>
	fire('push', { data: text === null ? null : { json: () => JSON.parse(text) } });

describe('the service worker', () => {
	it('shows what the message says', async () => {
		await push('{"title":"BudgetPilot","body":"2 nouvelles alertes"}');
		expect(showNotification).toHaveBeenCalledExactlyOnceWith('BudgetPilot', {
			body: '2 nouvelles alertes',
			icon: '/brand/icon-192.png',
			data: '/alerts'
		});
	});

	it.each([null, 'not JSON'])('still shows something for %s', async (text) => {
		await push(text);
		expect(showNotification).toHaveBeenCalledExactlyOnceWith('BudgetPilot', expect.anything());
	});

	it('opens the alerts, or goes to them where they are open', async () => {
		const close = vi.fn();
		const focus = vi.fn(async () => {});
		pages = [{ url: 'https://bp.test/budgets', focus: vi.fn() }];
		await fire('notificationclick', { notification: { close } });
		expect(openWindow).toHaveBeenCalledExactlyOnceWith('/alerts');
		pages.push({ url: 'https://bp.test/alerts', focus });
		await fire('notificationclick', { notification: { close } });
		expect(focus).toHaveBeenCalledOnce();
		expect(openWindow).toHaveBeenCalledOnce();
		expect(close).toHaveBeenCalledTimes(2);
	});

	// A `fetch` handler or a cache is how figures would come to stay on the device.
	it('sees no page and keeps nothing', () => {
		expect([...handlers.keys()].sort()).toEqual(['install', 'notificationclick', 'push']);
		const source = readFileSync('src/service-worker.ts', 'utf8');
		expect(source).not.toMatch(/\bcaches\b|indexedDB|\$service-worker/);
	});

	it('is registered by no visit', () => {
		expect(kitConfig.serviceWorker).toEqual({ register: false });
	});
});
