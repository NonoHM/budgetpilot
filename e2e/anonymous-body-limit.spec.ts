import { expect, test } from '@playwright/test';
import { E2E_BASE_URL, E2E_LOCALE } from './config';

/**
 * #1434, the BUILT-SERVER half. hooks.server.spec.ts calls handleAuth directly, so it stays green
 * if handleAuth leaves `sequence(...)`; only a real response separates « refused before the action
 * read it » from « the sign-in form answered ». Anonymous: the suite's shared session is dropped
 * below, since a signed-in body is left to BODY_SIZE_LIMIT. The Origin is the app's own, because
 * kit's origin check answers 403 before any hook, and a non-browser attacker sets it freely.
 */
const HEADERS = {
	'content-type': 'application/x-www-form-urlencoded',
	'Accept-Language': E2E_LOCALE,
	Origin: E2E_BASE_URL
};
const OVERSIZED = 'a&'.repeat(512 * 1024);

test.use({ storageState: { cookies: [], origins: [] } });

test('an anonymous sign-in body above 16 KiB is refused before the action reads it', async ({
	request
}) => {
	const response = await request.post(`${E2E_BASE_URL}/login`, {
		headers: HEADERS,
		data: OVERSIZED,
		maxRedirects: 0
	});

	expect(response.status()).toBe(413);
	expect(await response.text()).toBe('Content Too Large');
});

// A redirect would leave kit draining the body off the socket after the answer, unbounded.
test('an anonymous body above 16 KiB to a protected page is refused, not redirected', async ({
	request
}) => {
	const response = await request.post(`${E2E_BASE_URL}/settings`, {
		headers: HEADERS,
		data: OVERSIZED,
		maxRedirects: 0
	});

	expect(response.status()).toBe(413);
});

test('an ordinary anonymous sign-in still reaches the action', async ({ request }) => {
	const response = await request.post(`${E2E_BASE_URL}/login`, {
		headers: HEADERS,
		data: 'email=body-limit-probe@example.test&password=not-a-real-credential',
		maxRedirects: 0
	});

	// The action's own refusal of an unknown account, not the hook's.
	expect(response.status()).toBe(400);
});
