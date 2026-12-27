import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { focusNeighbour } from './focus';

const row = (id: string) => document.getElementById(id) as HTMLElement;
const focused = () => document.activeElement?.closest('[id]')?.id;

beforeEach(() => {
	document.body.innerHTML = `<div id="main-content" tabindex="-1"><ul>
		${['a', 'b', 'c'].map((id) => `<li id="${id}"><button>${id}</button></li>`).join('')}
	</ul><button id="elsewhere">x</button></div>`;
});
afterEach(() => document.body.replaceChildren());

describe('focusNeighbour', () => {
	it('moves to the row after the one that left', () => {
		const refocus = focusNeighbour(row('b'));
		row('b').remove();
		refocus();
		expect(focused()).toBe('c');
	});

	it('falls back to the row before when the last one left', () => {
		const refocus = focusNeighbour(row('c'));
		row('c').remove();
		refocus();
		expect(focused()).toBe('b');
	});

	// A leaving row stays in the document while it animates, inert.
	it('skips a neighbour that is leaving too', () => {
		const refocus = focusNeighbour(row('a'));
		row('a').inert = true;
		row('b').inert = true;
		refocus();
		expect(focused()).toBe('c');
	});

	it('lands on the page content when no row is left', () => {
		const refocus = focusNeighbour(row('a'));
		document.querySelector('ul')!.remove();
		refocus();
		expect(focused()).toBe('main-content');
	});

	it('gives the focus back to a row that stayed', () => {
		const refocus = focusNeighbour(row('b'));
		refocus();
		expect(focused()).toBe('b');
	});

	it('leaves the focus where the member put it meanwhile', () => {
		const refocus = focusNeighbour(row('b'));
		row('b').remove();
		row('elsewhere').focus();
		refocus();
		expect(focused()).toBe('elsewhere');
	});

	// What SvelteKit does while it applies the answer.
	it('gives back the place the member held before the page blurred it', () => {
		const refocus = focusNeighbour(row('b'));
		row('elsewhere').focus();
		const held = document.activeElement;
		(held as HTMLElement).blur();
		row('b').remove();
		refocus(held);
		expect(focused()).toBe('elsewhere');
	});
});
