import { afterEach, describe, expect, it } from 'vitest';
import './layout.css';

/** A classed element, drawn by the browser: the class name alone says nothing about its corner. */
function corner(className: string) {
	const element = document.body.appendChild(document.createElement('div'));
	element.className = `probe-corner ${className}`;
	const style = getComputedStyle(element);
	return {
		shape: style.getPropertyValue('corner-top-left-shape'),
		radius: parseFloat(style.borderTopLeftRadius)
	};
}

describe('corners', () => {
	afterEach(() => document.querySelectorAll('.probe-corner').forEach((e) => e.remove()));

	// A squircle cuts less of the corner than an arc of the same radius, so 12 px of it reads as a
	// square. Separates « every corner takes the shape » from « and keeps the size it was drawn at ».
	it.each([
		['rounded-md', 6],
		['rounded-lg', 8],
		['rounded-xl', 12],
		['rounded-3xl', 24]
	])('draws %s as a squircle with a wider radius than its arc', (className, arc) => {
		expect(CSS.supports('corner-shape', 'squircle')).toBe(true);
		const { shape, radius } = corner(className);
		expect(shape).toBe('superellipse(2)');
		expect(radius).toBeGreaterThan(arc * 1.4);
		expect(radius).toBeLessThan(arc * 1.9);
	});

	it('leaves a pill round', () => {
		expect(corner('rounded-full').shape).toBe('superellipse(1)');
	});
});
