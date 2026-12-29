const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

/** A display choice the browser keeps for itself, a year at a time. Never anything secret. */
export function browserCookie(name: string, value: string, secure: boolean): string {
	return [
		`${name}=${value}`,
		'path=/',
		`max-age=${ONE_YEAR_SECONDS}`,
		'samesite=lax',
		...(secure ? ['secure'] : [])
	].join('; ');
}

/** `cookies` is `document.cookie`. */
export function readBrowserCookie(cookies: string, name: string): string | null {
	const kept = cookies.split('; ').find((cookie) => cookie.startsWith(`${name}=`));
	return kept?.slice(name.length + 1) ?? null;
}
