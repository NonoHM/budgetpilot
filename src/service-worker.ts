/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

/**
 * Shows the alerts of a member who asked for them (#1734), and nothing else. Registered when they
 * turn it on, not on a visit (`serviceWorker.register` in kit.config.js). It listens to no `fetch` and
 * opens no cache, so no page and no figure is kept on the device (#1191);
 * `src/lib/serviceWorker.spec.ts` holds that.
 */
const worker = globalThis as unknown as ServiceWorkerGlobalScope;
const ALERTS = '/alerts';

// Nothing is cached, so a new version has nothing to wait for.
worker.addEventListener('install', () => void worker.skipWaiting());

worker.addEventListener('push', (event) => {
	// A browser that receives a message and shows nothing withdraws the permission.
	const { title = 'BudgetPilot', body } = read(event.data);
	event.waitUntil(
		worker.registration.showNotification(title, {
			body,
			icon: '/brand/icon-192.png',
			data: ALERTS
		})
	);
});

function read(data: PushMessageData | null): { title?: string; body?: string } {
	try {
		return data?.json() ?? {};
	} catch {
		return {};
	}
}

worker.addEventListener('notificationclick', (event) => {
	event.notification.close();
	event.waitUntil(openAlerts());
});

async function openAlerts(): Promise<void> {
	const pages = await worker.clients.matchAll({ type: 'window', includeUncontrolled: true });
	const open = pages.find((page) => new URL(page.url).pathname === ALERTS);
	await (open ? open.focus() : worker.clients.openWindow(ALERTS));
}
