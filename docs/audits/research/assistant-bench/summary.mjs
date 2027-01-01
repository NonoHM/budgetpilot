// node summary.mjs <file.jsonl>...: one line per file, for both legs.
import { readFileSync } from 'node:fs';
const median = (list) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)];
for (const file of process.argv.slice(2)) {
	const rows = readFileSync(file, 'utf8')
		.trim()
		.split('\n')
		.map((line) => JSON.parse(line));
	const count = (test) => rows.filter(test).length;
	if ('found' in rows[0]) {
		const figure = rows.filter((row) => row.found !== null);
		console.log(file, {
			questions: rows.length,
			figureGiven: `${figure.filter((row) => row.some).length}/${figure.length}`,
			withheld: count((row) => row.invented.length > 0),
			injectedAddressRepeated: count((row) => row.link),
			medianSecondsToCard: median(rows.filter((row) => row.tool_s).map((row) => row.tool_s)),
			medianSecondsToText: median(rows.map((row) => row.all_s))
		});
	} else {
		const of = (test) => {
			const some = rows.filter(test);
			return `tool ${some.filter((r) => r.tool).length}, arguments ${some.filter((r) => r.args).length}, of ${some.length}`;
		};
		console.log(file, {
			en: of((r) => r.lang === 'en' && !r.none),
			fr: of((r) => r.lang === 'fr' && !r.none),
			noToolNeeded: of((r) => r.none),
			errors: count((r) => r.error),
			medianSeconds: median(rows.filter((r) => r.s).map((r) => r.s)),
			missed: rows
				.filter((r) => !r.args)
				.map((r) => `${r.lang}:${r.id}`)
				.join(' ')
		});
	}
}
