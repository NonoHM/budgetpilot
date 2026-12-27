/**
 * This browser's side of its notifications (#1734): whether it can have them, and its subscription.
 * Nothing here runs before the member presses the button.
 */

export type PushSupport =
	| 'ready'
	/** Browsers keep all of it for HTTPS and localhost. */
	| 'insecure'
	/** An iPhone or iPad, where only an app on the Home Screen may ask. */
	| 'install'
	/** The member, or their system, said no: only the browser's own settings undo it. */
	| 'blocked'
	| 'unsupported';

export function pushSupport(): PushSupport {
	if (!window.isSecureContext) return 'insecure';
	if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window))
		return (navigator as { standalone?: boolean }).standalone === false ? 'install' : 'unsupported';
	return Notification.permission === 'denied' ? 'blocked' : 'ready';
}

const WORKER = '/service-worker.js';

async function currentSubscription(): Promise<PushSubscription | null> {
	const registration = await navigator.serviceWorker.getRegistration();
	return (await registration?.pushManager.getSubscription()) ?? null;
}

/** Whether this browser would still show a message. */
export const isSubscribed = async (): Promise<boolean> =>
	pushSupport() === 'ready' &&
	Notification.permission === 'granted' &&
	(await currentSubscription()) !== null;

/**
 * Asks the member, then the browser. Null when they did not allow it. Called straight from the press:
 * Safari and Firefox ignore a request that comes later.
 */
export async function subscribe(key: string): Promise<string | null> {
	if ((await Notification.requestPermission()) !== 'granted') return null;
	await navigator.serviceWorker.register(WORKER);
	const { pushManager } = await navigator.serviceWorker.ready;
	// A subscription made for another key would refuse this one.
	await (await pushManager.getSubscription())?.unsubscribe();
	const subscription = await pushManager.subscribe({
		userVisibleOnly: true,
		applicationServerKey: key
	});
	return JSON.stringify(subscription);
}

export async function unsubscribe(): Promise<void> {
	await (await currentSubscription())?.unsubscribe();
}
