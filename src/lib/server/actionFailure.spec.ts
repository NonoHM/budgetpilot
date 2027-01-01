import { beforeEach, describe, expect, it, vi } from 'vitest';
import { error } from '@sveltejs/kit';
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/client';
import * as m from '$lib/paraglide/messages';
import { actionFailure } from './actionFailure';

const logged = vi.hoisted(() => [] as { event: string; attributes: Record<string, unknown> }[]);
vi.mock('$lib/server/logging', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/logging')>()),
	log: (event: never) => {
		logged.push(event);
	}
}));

const thrownBy = (run: () => unknown): unknown => {
	try {
		run();
	} catch (caught) {
		return caught;
	}
};

/** #2022: a full disk was answered « Invalid input », with no trace for whoever runs the instance. */
describe('actionFailure', () => {
	beforeEach(() => {
		logged.length = 0;
	});

	it('answers the sentence and the status the application chose, and logs nothing', () => {
		const authored = thrownBy(() => error(404, 'Budget introuvable'));
		expect(actionFailure(authored)).toEqual({ status: 404, message: 'Budget introuvable' });
		expect(logged).toEqual([]);
	});

	it('answers 500 to a database error, and logs its class and code only', () => {
		const caught = new PrismaClientKnownRequestError('Failing row contains (Loyer, 1200)', {
			code: 'P2039',
			clientVersion: '7'
		});
		expect(actionFailure(caught)).toEqual({ status: 500, message: m.error_generic_description() });
		expect(logged).toEqual([
			{
				event: 'budgetpilot.request.failed',
				attributes: {
					'error.type': 'PrismaClientKnownRequestError',
					'budgetpilot.error.code': 'P2039',
					'http.response.status_code': 500,
					'budgetpilot.error.id': expect.stringMatching(/^[0-9a-f-]{36}$/)
				}
			}
		]);
	});

	// #277: an English internal never reaches a French form. `RangeError` is the measured instance
	// (#275); an object shaped like an authored error is not one.
	it.each([
		['a RangeError', new RangeError('Invalid time value')],
		['a thrown string', 'boom'],
		['undefined', undefined],
		['a look-alike', { status: 400, body: { message: 'leak' } }]
	])('never shows %s', (_, caught) => {
		expect(actionFailure(caught)).toEqual({ status: 500, message: m.error_generic_description() });
		expect(logged).toHaveLength(1);
	});
});
