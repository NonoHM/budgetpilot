import { describe, expect, it } from 'vitest';
import { EcbFileRefused, readEcbFile } from './ecbFile';

const envelope = (cubes: string) =>
	`<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
	<gesmes:subject>Reference rates</gesmes:subject>
	<gesmes:Sender>
		<gesmes:name>European Central Bank</gesmes:name>
	</gesmes:Sender>
	<Cube>${cubes}</Cube>
</gesmes:Envelope>`;

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('readEcbFile (#1452): untrusted bytes from the ECB, read against a closed shape', () => {
	it('reads every row of every day, rate kept as written', () => {
		const read = readEcbFile(
			envelope(`
			<Cube time='2026-11-27'><Cube currency='USD' rate='1.0827'/><Cube currency='GBP' rate='0.83400'/></Cube>
			<Cube time='2026-11-26'><Cube currency='USD' rate='1.0811'/></Cube>`)
		);
		expect(read).toEqual({
			rows: [
				{ date: day('2026-11-27'), currency: 'USD', rate: '1.0827' },
				{ date: day('2026-11-27'), currency: 'GBP', rate: '0.83400' },
				{ date: day('2026-11-26'), currency: 'USD', rate: '1.0811' }
			],
			refused: 0,
			skipped: 0
		});
	});

	// Each refused row separates « stored » from « dropped and counted as damage »: a rate the
	// grammar refuses, a date that is not a calendar day.
	it.each([
		["<Cube time='2026-11-27'><Cube currency='USD' rate='0'/></Cube>", 'zero rate'],
		["<Cube time='2026-11-27'><Cube currency='USD' rate='-1.08'/></Cube>", 'negative rate'],
		["<Cube time='2026-11-27'><Cube currency='USD' rate='1e3'/></Cube>", 'exponent'],
		["<Cube time='2026-02-30'><Cube currency='USD' rate='1.08'/></Cube>", 'no such day'],
		["<Cube time='27/11/2026'><Cube currency='USD' rate='1.08'/></Cube>", 'not ISO']
	])('drops and counts %s (%s)', (cubes) => {
		expect(readEcbFile(envelope(cubes))).toEqual({ rows: [], refused: 1, skipped: 0 });
	});

	// Skipped, not refused: a withdrawn code (the history file carries TRL to LTL) or the anchor is
	// not damage, so it must not inflate the count an operator reads as damage.
	it.each([
		["<Cube time='2026-11-27'><Cube currency='TRL' rate='1.2'/></Cube>", 'withdrawn code'],
		["<Cube time='2026-11-27'><Cube currency='usd' rate='1.2'/></Cube>", 'lower-case code'],
		["<Cube time='2026-11-27'><Cube currency='EUR' rate='1'/></Cube>", 'the anchor itself']
	])('skips and counts %s (%s)', (cubes) => {
		expect(readEcbFile(envelope(cubes))).toEqual({ rows: [], refused: 0, skipped: 1 });
	});

	it('refuses a file with a DOCTYPE, so no entity is ever declared', () => {
		const text = envelope(
			"<Cube time='2026-11-27'><Cube currency='USD' rate='1.08'/></Cube>"
		).replace('<gesmes:Envelope', '<!DOCTYPE x [<!ENTITY r "1.08">]><gesmes:Envelope');
		expect(() => readEcbFile(text)).toThrow(EcbFileRefused);
	});

	// Each one separates « read by the closed grammar » from « file refused whole »: a token the ECB
	// never writes, a nesting it never writes, or an entity reference.
	it.each([
		["<Cube><Cube currency='USD' rate='1.08'/></Cube>", 'a day with no date'],
		["<Cube time='2026-11-27'><Cube currency='USD'/></Cube>", 'a row with no rate'],
		["<Cube time='2026-11-27'><Cube rate='1.08' currency='USD'/></Cube>", 'reordered attributes'],
		["<Cube time='2026-11-27'><Cube currency='USD' rate='&r;'/></Cube>", 'an entity reference'],
		["<Cube time='2026-11-27'><!-- x --><Cube currency='USD' rate='1.08'/></Cube>", 'a comment'],
		["<Cube time='2026-11-27'>1.08<Cube currency='USD' rate='1.08'/></Cube>", 'a text node'],
		["<Cube currency='USD' rate='1.08'/>", 'a rate outside a day'],
		["<Cube time='2026-11-27'><Cube time='2026-11-26'></Cube></Cube>", 'a day inside a day'],
		["</Cube><Cube time='2026-11-27'></Cube>", 'a close with nothing open']
	])('refuses the whole file for %s (%s)', (cubes) => {
		expect(() => readEcbFile(envelope(cubes))).toThrow(EcbFileRefused);
	});

	it('refuses a file that is not well-formed', () => {
		expect(() =>
			readEcbFile(envelope("<Cube time='2026-11-27'><Cube currency='USD' rate='1.08'>"))
		).toThrow(EcbFileRefused);
	});

	it('refuses a document that is not the ECB envelope', () => {
		expect(() => readEcbFile('<html><Cube time="2026-11-27"></Cube></html>')).toThrow(
			EcbFileRefused
		);
	});

	it('refuses an envelope with no rate at all', () => {
		expect(() => readEcbFile(envelope(''))).toThrow(EcbFileRefused);
	});
});
