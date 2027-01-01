import { expect, it } from 'vitest';

// Without it, a browser that lost its zone would pass every test on a runner in UTC (#2025).
it('runs the component tests away from UTC', () => {
	expect(new Date().getTimezoneOffset()).not.toBe(0);
});
