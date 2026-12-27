import { log } from '$lib/server/logging';
import type { AlertPushOutcome } from '$lib/server/logging/events';
import { ATTRIBUTE as A, EVENT as E } from '$lib/server/logging/names';
import { fetchWithRedirectGuard, SsrfRedirectError } from '$lib/server/net/redirectGuard';
import type { PushTarget } from './pushTarget';

/**
 * THE ONE PATH OUT for an alert (#1458). It takes a `PushTarget`, which only `parsePushAddress`
 * makes, so nothing reaches a server the operator has not listed. Every redirect is refused, the
 * answer is never read, and a failure says only which of four kinds it is.
 */

export const PUSH_TIMEOUT_MS = 10_000;

export interface PushMessage {
	title: string;
	body: string;
	/** Opened when the notification is pressed. */
	url: string | null;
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
	target: PushTarget,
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
	target: PushTarget,
	message: PushMessage,
	fetchImpl: typeof fetch | undefined
): Promise<AlertPushOutcome> {
	const { url, headers, json } = requestFor(target, message);
	try {
		const response = await fetchWithRedirectGuard(
			url,
			{
				method: 'POST',
				headers: { 'Content-Type': 'application/json', ...headers },
				body: JSON.stringify(json),
				credentials: 'omit',
				signal: AbortSignal.timeout(PUSH_TIMEOUT_MS)
			},
			{ fetchImpl, upstream: 'alert_push', isRedirectTargetAllowed: () => false }
		);
		await response.body?.cancel();
		// 200 and nothing else: all three answer it, and Apprise's 204 means nothing was sent.
		return response.status === 200 ? 'sent' : 'status';
	} catch (caught) {
		return caught instanceof SsrfRedirectError ? 'redirect' : 'network';
	}
}
