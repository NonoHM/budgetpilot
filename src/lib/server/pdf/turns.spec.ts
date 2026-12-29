import { describe, expect, it } from 'vitest';
import { oneAtATime } from './turns';

const job = () => {
	let finish = () => {};
	const done = new Promise<void>((resolve) => (finish = resolve));
	return { done, finish };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('oneAtATime', () => {
	it('runs one job at a time, and a member who asks twice lets another go in between', async () => {
		const started: string[] = [];
		const jobs = { a1: job(), a2: job(), b1: job() };
		const run = (name: keyof typeof jobs) =>
			oneAtATime(name[0], async () => {
				started.push(name);
				await jobs[name].done;
				return name;
			});
		const all = [run('a1'), run('a2'), run('b1')];
		await settle();
		expect(started).toEqual(['a1']);
		jobs.a1.finish();
		await settle();
		expect(started).toEqual(['a1', 'b1']);
		jobs.b1.finish();
		await settle();
		expect(started).toEqual(['a1', 'b1', 'a2']);
		jobs.a2.finish();
		expect(await Promise.all(all)).toEqual(['a1', 'a2', 'b1']);
	});

	it('goes on after a job that failed', async () => {
		const failed = oneAtATime('a', async () => {
			throw new Error('no');
		});
		await expect(failed).rejects.toThrow('no');
		await expect(oneAtATime('a', async () => 'next')).resolves.toBe('next');
	});
});
