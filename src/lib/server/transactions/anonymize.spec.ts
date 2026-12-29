import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
	anonymizeDetailText,
	anonymizeReference,
	maskFileName,
	maskGroupedNumbers,
	replaceReferences,
	truncateText
} from './anonymize';

describe('truncateText', () => {
	it('laisse intact un texte sous la limite', () => {
		expect.assertions(1);
		expect(truncateText('Loyer', 10)).toBe('Loyer');
	});

	it('tronque et ajoute une ellipse au-delà de la limite', () => {
		expect.assertions(1);
		expect(truncateText('Un très long libellé de transaction', 10)).toBe('Un très l…');
	});

	it('collapse les espaces multiples avant de mesurer la longueur', () => {
		expect.assertions(1);
		expect(truncateText('  a    b  ', 10)).toBe('a b');
	});

	it('gère la chaîne vide', () => {
		expect.assertions(1);
		expect(truncateText('', 10)).toBe('');
	});
});

describe('anonymizeDetailText', () => {
	it('masque un motif de carte bancaire avec préfixe numérique', () => {
		expect.assertions(1);
		expect(anonymizeDetailText('1234 CB****5678 ACHAT')).toBe('CB****ACHAT');
	});

	it('masque un motif de carte bancaire sans préfixe numérique', () => {
		expect.assertions(1);
		expect(anonymizeDetailText('PAIEMENT CB**1234 BOULANGERIE')).toBe('PAIEMENT CB****BOULANGERIE');
	});

	it('masque une suite d’étoiles suivie de chiffres', () => {
		expect.assertions(1);
		expect(anonymizeDetailText('CARTE ****12 PARIS')).toBe('CARTE ****PARIS');
	});

	it('masque une référence alphanumérique longue', () => {
		expect.assertions(1);
		expect(anonymizeDetailText('VIR REF1234567890 SALAIRE')).toBe('VIR REF… SALAIRE');
	});

	it('masque une longue suite de chiffres (numéro de compte/référence)', () => {
		expect.assertions(1);
		expect(anonymizeDetailText('VIREMENT 12345678901 RECU')).toBe('VIREMENT 123… RECU');
	});

	it('ne modifie pas un texte sans motif sensible', () => {
		expect.assertions(1);
		expect(anonymizeDetailText('Courses supermarché')).toBe('Courses supermarché');
	});

	it('gère la chaîne vide', () => {
		expect.assertions(1);
		expect(anonymizeDetailText('')).toBe('');
	});

	it('gère un format déjà masqué sans erreur (idempotent sur le motif étoile)', () => {
		expect.assertions(1);
		expect(anonymizeDetailText('CB**** ACHAT')).toBe('CB**** ACHAT');
	});

	it('tronque le résultat au-delà de 96 caractères après masquage', () => {
		expect.assertions(1);
		const longLabel = `ACHAT ${'x'.repeat(120)}`;
		const result = anonymizeDetailText(longLabel);
		expect(result.length).toBeLessThanOrEqual(96);
	});

	it('accepte une longueur de troncature personnalisée', () => {
		expect.assertions(1);
		expect(anonymizeDetailText('Courses supermarché du quartier', 18)).toBe('Courses supermarc…');
	});
});

describe('anonymizeReference', () => {
	it('masque chaque segment séparé par un pipe indépendamment', () => {
		expect.assertions(1);
		expect(anonymizeReference('12345678901|REF1234567890')).toBe('123…|REF…');
	});

	it('gère un segment unique sans pipe', () => {
		expect.assertions(1);
		expect(anonymizeReference('12345678901')).toBe('123…');
	});

	it('gère la chaîne vide', () => {
		expect.assertions(1);
		expect(anonymizeReference('')).toBe('');
	});
});

/**
 * The masks run on every imported cell, so their cost has to grow with the text and not with its
 * square (ASVS v5.0.0-15.2.2). What they mask must not move: the former patterns are the oracle.
 */
describe('the masks read a text once', () => {
	const text = fc
		.array(
			fc.constantFrom('1', '23', 'A', 'REF', 'ref', 'z', '_', '*', '**', ' ', '-', 'CB', 'é'),
			{
				maxLength: 24
			}
		)
		.map((parts) => parts.join(''));

	it('masks exactly what the former patterns masked', () => {
		fc.assert(
			fc.property(text, (value) => {
				expect(replaceReferences(value, () => '#')).toBe(
					value.replace(/\b(?:REF[A-Z0-9]{3,}|[A-Z0-9]*\d[A-Z0-9]{6,})\b/g, '#')
				);
				expect(replaceReferences(value, () => '#', { anyCase: true })).toBe(
					value.replace(/\b(?:REF[A-Z0-9]{3,}|[A-Z0-9]*\d[A-Z0-9]{6,})\b/gi, '#')
				);
				const collapsed = value.trim().replace(/\s+/g, ' ');
				const former = collapsed
					.replace(/\b\d{4,}\s*CB\*+\d+[-\s]*/gi, 'CB****')
					.replace(/\bCB\*+\d+[-\s]*/gi, 'CB****')
					.replace(/\*{2,}\d{2,}[-\s]*/g, '****')
					.replace(
						/\b(?:REF[A-Z0-9]{3,}|[A-Z0-9]*\d[A-Z0-9]{6,})\b/g,
						(match) => `${match.slice(0, 3)}…`
					)
					.replace(/\b\d{8,}\b/g, (match) => `${match.slice(0, 4)}…`);
				expect(anonymizeDetailText(value, 1_000)).toBe(truncateText(former, 1_000));
			}),
			{ numRuns: 3_000 }
		);
	});

	it.each([
		['a long number', '1'.repeat(100_000) + 'a'],
		['a long mask', '*'.repeat(100_000)]
	])('stays quick on %s', (_, value) => {
		// Two orders of magnitude under the former cost, so a busy machine does not turn it red.
		const start = performance.now();
		anonymizeDetailText(value);
		expect(performance.now() - start).toBeLessThan(1_000);
	});
});

describe('maskGroupedNumbers', () => {
	it.each([
		['VIR FR76 3000 6000 0112 3456 7890 189 LOYER', 'VIR FR76… LOYER'],
		['vir fr7630006000011234567890189 loyer', 'vir FR76… loyer'],
		['GB00 TEST 1234 5678 9012 34', 'GB00…'],
		['VIR BE00 5390 0754 7034 LOYER MARS', 'VIR BE00… LOYER MARS'],
		['ES00 2100 0418 4502 0005 1332 BE00 5390 0754 7034', 'ES00… BE00…'],
		['CARTE 4242 4242 4242 4242', 'CARTE 4242…'],
		['CARTE 4242  4242  4242  4242', 'CARTE 4242…'],
		['AMEX 3000 000000 00000', 'AMEX 3000…'],
		['CARTE 4242-4242-4242-4242 PARIS', 'CARTE 4242… PARIS']
	])('hides %s', (value, shown) => {
		expect.assertions(1);
		expect(maskGroupedNumbers(value)).toBe(shown);
	});

	it.each([
		'Impots 2024 2025 2026',
		'tel 0800 1234 5678',
		'at 12 rue Paul Bert',
		'le 12 juin pour deux mois',
		'A4 1234 5678'
	])('leaves %s alone', (value) => {
		expect.assertions(1);
		expect(maskGroupedNumbers(value)).toBe(value);
	});

	it.each(['FR76 '.repeat(20_000), 'fr76'.repeat(25_000), '1234 '.repeat(20_000)])(
		'stays quick on a long text',
		(value) => {
			const start = performance.now();
			maskGroupedNumbers(value);
			expect(performance.now() - start).toBeLessThan(1_000);
		}
	);
});

describe('maskFileName', () => {
	it.each([
		['00012345678.csv', '0001….csv'],
		['releve_12345678901_20260105.ofx', 'releve_1234…_20260105.ofx'],
		['GB00NWBK60161331926819.csv', 'GB00NWBK6016….csv'],
		['4242 4242 4242 4242.csv', '4242….csv'],
		['4242-4242-4242-4242.pdf', '4242….pdf'],
		['export 05012026.csv', 'export 05012026.csv'],
		['export 2026-01-05.csv', 'export 2026-01-05.csv'],
		['january.csv', 'january.csv'],
		['NL00 ABNA 0417 1643 00.csv', 'NL00 ABNA 0417….csv'],
		['3782 822463 10005.pdf', '3782….pdf'],
		['4242.4242.4242.4242.csv', '4242….csv'],
		['1234 5678.csv', '1234….csv'],
		['12-34-56 12345678.csv', '12-3….csv'],
		['1234 5678-20260105-1234 5678.csv', '1234…-20260105-1234….csv'],
		['2026-01-01_2026-01-31.csv', '2026-01-01_2026-01-31.csv'],
		['31.12.2025-143012.csv', '31.12.2025-143012.csv'],
		['1234 20260105 5678.csv', '1234….csv'],
		['1234     5678.csv', '1234….csv']
	])('gives %s as %s', (name, shown) => {
		expect.assertions(1);
		expect(maskFileName(name)).toBe(shown);
	});

	it.each([
		'1'.repeat(200_000),
		'1-'.repeat(100_000),
		'2026-01-'.repeat(25_000),
		'1...'.repeat(50_000)
	])('stays quick on a long name', (name) => {
		const start = performance.now();
		maskFileName(name);
		expect(performance.now() - start).toBeLessThan(1_000);
	});
});
