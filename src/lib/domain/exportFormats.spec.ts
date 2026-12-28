import { describe, expect, it } from 'vitest';
import { EXPORT_FORMATS, parseExportFormat } from './exportFormats';

describe('parseExportFormat', () => {
	it('reads every registered format', () => {
		expect(EXPORT_FORMATS.map((id) => parseExportFormat(id))).toEqual([...EXPORT_FORMATS]);
	});

	// The link that works without JavaScript, and every link saved before the dialog existed.
	it('is CSV when the address names no format', () => {
		expect([parseExportFormat(null), parseExportFormat('')]).toEqual(['csv', 'csv']);
	});

	it.each(['CSV', 'pdf ', 'constructor', '__proto__', '../csv'])('refuses %s', (value) => {
		expect(parseExportFormat(value)).toBeNull();
	});
});
