import { log } from '$lib/server/logging';
import type { AlertPushOutcome } from '$lib/server/logging/events';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { fetchWithRedirectGuard, SsrfRedirectError } from '$lib/server/net/redirectGuard';
import type { PushTarget } from './pushTarget';
import { encryptForBrowser, vapidAuthorization, type BrowserTarget } from './webPush';

/**
 * THE ONE PATH OUT for an alert (#1458, #1734). It takes a `PushTarget`, which only
 * `parsePushAddress` makes, or a `BrowserTarget`, which only `parseSubscription` makes, so nothing
 * reaches a server the operator has not listed. Every redirect is refused, the answer is never read,
 * and a failure says only which of a few kinds it is.
 */

export const PUSH_TIMEOUT_MS = 10_000;

export interface PushMessage {
	title: string;
	body: string;
	/** Opened when the notification is pressed. */
	url: string | null;
}

/** How long a push service keeps a message for a browser that is off: the next one says as much. */
const BROWSER_TTL_S = 24 * 3600;

async function browserRequest(target: BrowserTarget, { title, body }: PushMessage) {
	return {
		url: target.endpoint,
		headers: {
			Authorization: await vapidAuthorization(new URL(target.endpoint).origin),
			'Content-Type': 'application/octet-stream',
			'Content-Encoding': 'aes128gcm',
			TTL: String(BROWSER_TTL_S)
		},
		// No address: `src/service-worker.ts` opens the app it belongs to, whatever a message says.
		body: new Uint8Array(encryptForBrowser(target, JSON.stringify({ title, body })))
	};
}

function serviceRequest(target: PushTarget, message: PushMessage) {
	const { url, headers, json } = requestFor(target, message);
	return {
		url,
		headers: { 'Content-Type': 'application/json', ...headers },
		body: JSON.stringify(json)
	};
}

function requestFor(
	target: PushTarget,
	{ title, body, url }: PushMessage
): { url: string; headers?: Record<string, string>; json: object } {
	switch (target.service) {
		case 'ntfy':
			// To the root and not to the topic: only there is the body JSON, so a title keeps its accents.
			return {
				url: `${target.origin}/`,
				...(target.authorization && { headers: { Authorization: target.authorization } }),
				json: { topic: target.topic, title, message: body, ...(url && { click: url }) }
			};
		case 'gotify':
			return {
				url: `${target.origin}/message`,
				headers: { 'X-Gotify-Key': target.token },
				json: {
					title,
					message: body,
					...(url && { extras: { 'client::notification': { click: { url } } } })
				}
			};
		case 'apprise':
			return {
				url: `${target.origin}/notify/${target.key}`,
				json: { title, body: url ? `${body}\n${url}` : body, format: 'text' }
			};
	}
}

export interface SendOptions {
	fetchImpl?: typeof fetch;
}

export async function sendPush(
	target: PushTarget | BrowserTarget,
	message: PushMessage,
	{ fetchImpl }: SendOptions = {}
): Promise<AlertPushOutcome> {
	const outcome = await send(target, message, fetchImpl);
	log({
		event: E.alertPush,
		attributes: { [A.alertPushService]: target.service, [A.alertPushOutcome]: outcome }
	});
	return outcome;
}

async function send(
	target: PushTarget | BrowserTarget,
	message: PushMessage,
	fetchImpl: typeof fetch | undefined
): Promise<AlertPushOutcome> {
	const isBrowser = target.service === 'browser';
	const { url, headers, body } = isBrowser
		? await browserRequest(target, message)
		: serviceRequest(target, message);
	try {
		const response = await fetchWithRedirectGuard(
			url,
			{
				method: 'POST',
				headers,
				body,
				credentials: 'omit',
				signal: AbortSignal.timeout(PUSH_TIMEOUT_MS)
			},
			{ fetchImpl, upstream: 'alert_push', isRedirectTargetAllowed: () => false }
		);
		await response.body?.cancel();
		// RFC 8030 names 404 for a subscription that ended, and every service also answers 410.
		if (isBrowser && (response.status === 404 || response.status === 410)) return 'gone';
		if (isBrowser) return response.ok ? 'sent' : 'status';
		// 200 and nothing else: all three answer it, and Apprise's 204 means nothing was sent.
		return response.status === 200 ? 'sent' : 'status';
	} catch (caught) {
		return caught instanceof SsrfRedirectError ? 'redirect' : 'network';
	}
}
