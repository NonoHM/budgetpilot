import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { CASES, HELD, TOOLS, system } from './cases.mjs';
const [, , model, cat, out, set] = process.argv;
const api = JSON.parse(readFileSync(new URL('./api-tools.json', import.meta.url)));
// The patterns of the dates are long and no model reads them: the description stays.
for (const x of api)
	for (const p of Object.values(x.function.parameters.properties ?? {})) delete p.pattern;
const tools = cat === 'api' ? api : TOOLS[cat];
writeFileSync(out, '');
export async function chat(body) {
	const r = await fetch('http://127.0.0.1:11434/api/chat', {
		method: 'POST',
		body: JSON.stringify({
			stream: false,
			think: false,
			keep_alive: '30m',
			options: { temperature: 0, seed: 1, num_ctx: 8192, num_predict: 300 },
			...body
		}),
		signal: AbortSignal.timeout(280000)
	});
	const j = await r.json();
	if (j.error && /think/.test(j.error)) {
		const { think: _think, ...rest } = body;
		return chat({ ...rest, think: undefined });
	}
	if (j.error) throw new Error(j.error);
	return j;
}
for (const lang of ['en', 'fr'])
	for (const c of set === 'held' ? HELD : CASES) {
		let j;
		try {
			j = await chat({
				model,
				tools,
				messages: [
					{ role: 'system', content: system(lang, cat) },
					{ role: 'user', content: c[lang] }
				]
			});
		} catch (e) {
			appendFileSync(out, JSON.stringify({ id: c.id, lang, error: e.message }) + '\n');
			continue;
		}
		const calls = (j.message.tool_calls ?? []).map((x) => ({
			name: x.function.name,
			args: x.function.arguments
		}));
		const gold = c[cat];
		const tool = c.none ? calls.length === 0 : calls.some((x) => gold[x.name]);
		const args = c.none ? tool : calls.some((x) => gold[x.name]?.(x.args));
		appendFileSync(
			out,
			JSON.stringify({
				id: c.id,
				lang,
				none: !!c.none,
				tool,
				args,
				calls,
				text: calls.length ? '' : j.message.content.slice(0, 200),
				s: +(j.total_duration / 1e9).toFixed(1),
				in: j.prompt_eval_count,
				outTok: j.eval_count,
				tps: +(j.eval_count / (j.eval_duration / 1e9)).toFixed(1)
			}) + '\n'
		);
	}
