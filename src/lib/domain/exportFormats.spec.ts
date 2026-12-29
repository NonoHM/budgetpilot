import { describe, expect, it } from 'vitest';
import {
	exportFormatCookie,
	EXPORT_FORMATS,
	lastExportFormat,
	parseExportFormat
} from './exportFormats';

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

describe('lastExportFormat', () => {
	const offered = ['xlsx', 'csv'] as const;

	it('is the one last exported', () => {
		const [cookie] = exportFormatCookie('csv', true).split('; ');
		expect(lastExportFormat(`bp-nav=collapsed; ${cookie}`, offered)).toBe('csv');
	});

	it.each(['', 'bp-export=', 'bp-export=ods', 'x-bp-export=csv'])(
		'is the first one offered when the browser holds « %s »',
		(cookies) => {
			expect(lastExportFormat(cookies, offered)).toBe('xlsx');
		}
	);
});
