import { CURRENCY_CODES } from '$lib/domain/currencies';

/**
 * The picker's options: every code the server accepts (#1451), labelled « JPY · Japanese Yen » in
 * the reader's language. The code leads because it is what statements and banks print; the name is
 * the runtime's, display only, so a missing name falls back to the code alone. Never stored.
 */
export function currencyOptions(locale: string): Array<{ value: string; label: string }> {
	const names = new Intl.DisplayNames([locale], { type: 'currency', fallback: 'none' });
	return CURRENCY_CODES.map((code) => {
		const name = names.of(code);
		return { value: code, label: name ? `${code} · ${name}` : code };
	});
}
