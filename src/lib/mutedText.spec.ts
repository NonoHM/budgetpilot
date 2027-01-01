import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * #909, #2024: zinc-400 on white is 2.62:1, under the 4.5:1 WCAG 2.2 asks of text (1.4.3). Muted text is
 * zinc-500, a warning amber-700. The lighter steps stay for what the criterion leaves out: an icon or a spinner beside its own
 * words, and a control that is off, whose line then says so.
 */
const files = execFileSync('git', ['ls-files', 'src/*.svelte'], { encoding: 'utf8' })
	.split('\n')
	.filter(Boolean);

const PALE =
	/(?<![\w:-])!?(?:placeholder:|class:)?text-(?:zinc-[1-4]00|amber-[1-6]00|(?:emerald|rose|indigo)-[1-5]00)\b/;
/** « {option.disabled ? », as opposed to the `disabled:` variant of a class. */
const INACTIVE = /\b(?:disabled|softDisabled|submitting|canApply|importable)\s*\?/;

/** The opening tags that paint pale text (an icon, a spinner and a drawing aside), and the script's own
 * class names. `aria-hidden` excuses nothing: it hides from a screen reader, not from the eye. */
function paleText(source: string): string[] {
	const script = source.slice(0, source.indexOf('</script>') + 1);
	const names = [...script.matchAll(/'[^'\n]*'/g)]
		.map(([text]) => text)
		.filter((t) => PALE.test(t));
	const tags = [
		...source.matchAll(/<([A-Za-z][\w.]*)(?:"[^"]*"|\{(?:[^{}]|\{[^{}]*\})*\}|[^>"{])*>/g)
	]
		.filter(([tag, name]) => !/^(?:Icon|Spinner|canvas)$/.test(name) && PALE.test(tag))
		.filter(([tag]) => !INACTIVE.test(tag))
		.map(([tag]) => tag.replace(/\s+/g, ' '));
	return [...names, ...tags];
}

describe('text keeps its contrast', () => {
	it('tells text from an icon and from a control that is off', () => {
		expect(paleText('<p class="text-xs text-zinc-400">Date</p>')).toHaveLength(1);
		expect(paleText("<span\n\tclass=\"a {b ? 'x' : 'text-zinc-400'}\">1</span>")).toHaveLength(1);
		expect(paleText('<Icon name="x" class="text-zinc-400" />')).toEqual([]);
		expect(paleText("<b class=\"{disabled ? 'text-zinc-400' : ''}\">1</b>")).toEqual([]);
		expect(paleText('<b class="text-zinc-400 disabled:opacity-40">1</b>')).toHaveLength(1);
		expect(paleText("<script>const A = '!text-zinc-400';</script>")).toHaveLength(1);
		expect(paleText('<p class="focus:ring-zinc-400 text-zinc-500">1</p>')).toEqual([]);
	});

	it('paints no text in a step too pale to read', () => {
		expect(files.length).toBeGreaterThan(150);
		const found = files.flatMap((file) =>
			paleText(readFileSync(file, 'utf8')).map((tag) => `${file}: ${tag.slice(0, 160)}`)
		);
		expect(found).toEqual([]);
	});
});
