/**
 * NOTHING A BROWSER KEEPS FOR HTTPS IS USED UNGUARDED (#2019). Over plain HTTP at a LAN address,
 * browsers leave out part of their API, and localhost never shows it: `crypto.randomUUID` stopped
 * most pages that way (#2014).
 *
 * The list is TypeScript's own description of the browser, where each of these carries the sentence
 * below, so it follows the TypeScript version. What it cannot see: a value typed `any`, and a
 * restriction that is no name in the API, such as a response header.
 */
const MARK = 'Available only in secure contexts';

/**
 * On MDN's list (docs/reference/standards/mdn-secure-contexts/), and without the sentence in
 * TypeScript 6.0.3.
 */
const UNMARKED = new Set([
	'Gamepad',
	'Geolocation',
	'Notification',
	'ReportingObserver',
	'getGamepads',
	'getUserMedia'
]);

const inBrowserTypes = (file) => /\/lib\.dom[^/]*\.d\.ts$/.test(file.fileName);

const isBrowserName = (symbol) =>
	symbol?.declarations?.some((declaration) => inBrowserTypes(declaration.getSourceFile())) ?? false;

/** Only the browser's own description counts, not a comment of ours that quotes the sentence. */
const isKeptForHttps = (symbol) =>
	symbol?.declarations?.some((declaration) => {
		const file = declaration.getSourceFile();
		if (!inBrowserTypes(file)) return false;
		return (
			UNMARKED.has(symbol.name) ||
			file.text.slice(declaration.pos, declaration.getStart(file)).includes(MARK)
		);
	}) ?? false;

/** @type {import('eslint').Rule.RuleModule} */
export const secureContext = {
	meta: {
		type: 'problem',
		schema: [],
		messages: {
			kept: 'Browsers have no « {{name}} » over plain HTTP, except on localhost (#2014). Use what every page has: $props.id() for an id, crypto.getRandomValues for a key. With a fallback, list the file in eslint.config.js.'
		}
	},
	create(context) {
		const services = context.sourceCode.parserServices;
		if (!services?.program)
			throw new Error('The secure context rule needs types: set parserOptions.projectService.');

		const reported = new Set();

		/** The name itself, or the kind of thing it holds: `caches` is unmarked, `CacheStorage` is not. */
		const check = (node, symbol, type) => {
			const found = [symbol, type?.getSymbol()].find(isKeptForHttps);
			if (!found) return;
			reported.add(node);
			context.report({ node, messageId: 'kept', data: { name: symbol?.name ?? found.name } });
		};

		return {
			// On the way out, so that `navigator.clipboard.writeText` is one report, on the clipboard.
			'MemberExpression:exit'(node) {
				if (reported.has(node.object)) return void reported.add(node);
				const { property } = node;
				if (!node.computed)
					check(node, services.getSymbolAtLocation(property), services.getTypeAtLocation(node));
				else if (typeof property.value === 'string')
					check(node, services.getTypeAtLocation(node.object).getProperty(property.value));
			},
			'ObjectPattern > Property'(node) {
				const name = node.key.name ?? node.key.value;
				check(node, services.getTypeAtLocation(node.parent).getProperty(name));
			},
			// A browser's name of its own, such as `caches`. Types are free: they are gone once the page runs.
			Identifier(node) {
				const { parent } = node;
				if (parent.type.startsWith('TS') || parent.type === 'Property') return;
				if (parent.type === 'MemberExpression' && parent.property === node) return;
				const symbol = services.getSymbolAtLocation(node);
				if (isBrowserName(symbol)) check(node, symbol, services.getTypeAtLocation(node));
			}
		};
	}
};
