import { describe, expect, it } from 'vitest';
import { error } from '@sveltejs/kit';
import { inspect } from 'node:util';
import {
	PrismaClientKnownRequestError,
	PrismaClientValidationError
} from '@prisma/client/runtime/client';
import {
	crashSite,
	describeErrorForLog,
	loggableError,
	OperatorFacingError,
	userFacingErrorMessage
} from './errors';
import { MAX_CRASH_SITE_LENGTH } from './logging/serialize';

/**
 * #277. Four route servers each carried a private `getErrorMessage`, and three of them ended
 * `caught instanceof Error ? caught.message : <fallback>` — so ANY error thrown anywhere under the
 * action reached the page verbatim: a Prisma message, a Zod internal, a null dereference, in
 * English, on a French form.
 *
 * The measured instance was `RangeError: Invalid time value` (#275) landing under the date field
 * where « date ISO invalide » exists two lines away. #275 fixes that predicate; the BRANCH that
 * decided to show it is the general defect and is what this covers.
 *
 * The rule: only errors the application AUTHORED are user-facing. `isHttpError` identifies exactly
 * those — `error(400, m.…())` is a message someone chose for a reader — and everything else takes
 * the caller's own catalogue sentence.
 *
 * One helper rather than four copies, because a helper with this name is exactly the shape that
 * gets copied: `upcoming-bills` had already written the correct version independently, and the
 * other three had not. Four places that agree are four places free to drift.
 */
describe('userFacingErrorMessage', () => {
	it('passes through a message the application chose', () => {
		// `error()` from Kit is how this app says « this sentence is for the reader ».
		const authored = (() => {
			try {
				error(400, 'Montant invalide');
			} catch (caught) {
				return caught;
			}
		})();

		expect(userFacingErrorMessage(authored, 'FALLBACK')).toBe('Montant invalide');
	});

	it('refuses an Error nobody wrote for a reader, however readable it looks', () => {
		// The exact shape #275 measured. `RangeError.message` reads like a sentence, which is why
		// it survived review: nothing about it announces that it is internal.
		expect(userFacingErrorMessage(new RangeError('Invalid time value'), 'FALLBACK')).toBe(
			'FALLBACK'
		);
		expect(userFacingErrorMessage(new Error('connect ECONNREFUSED'), 'FALLBACK')).toBe('FALLBACK');
	});

	it('refuses a thrown non-Error too', () => {
		expect(userFacingErrorMessage('boom', 'FALLBACK')).toBe('FALLBACK');
		expect(userFacingErrorMessage(undefined, 'FALLBACK')).toBe('FALLBACK');
		expect(userFacingErrorMessage({ message: 'looks like one' }, 'FALLBACK')).toBe('FALLBACK');
	});
});

/**
 * #816. The other face of the same question: what a caught error may say to the OPERATOR's log.
 *
 * The marker stands for a user's data. The measurement that opened this (a database error raised
 * while writing a transaction whose label carried the marker, on the built server) found it in the
 * captured log on both paths: in Prisma's message on the request path, and in the nested
 * `meta.driverAdapterError.cause.originalMessage` that Node's printer walks on the boot path. So
 * the fixtures put it in BOTH places, and every assertion reads the whole serialised result, not a
 * field: a classifier that copied `meta` into its output would pass a test looking at `message`.
 */
const MARKER = 'L0MRK7c41q';

function prismaErrorQuotingARow(): PrismaClientKnownRequestError {
	return new PrismaClientKnownRequestError(
		`Invalid \`prisma.transaction.update()\` invocation:\n\nrefused row Grocery ${MARKER}`,
		{
			code: 'P2003',
			clientVersion: '7',
			meta: { driverAdapterError: { cause: { originalMessage: `refused row Grocery ${MARKER}` } } }
		}
	);
}

describe('loggableError', () => {
	it('keeps the class name and the code of a database error, and nothing it quoted', () => {
		const caught = prismaErrorQuotingARow();
		// Calibration in the same test: the fixture does carry the marker where the leak was measured.
		expect(caught.message).toContain(MARKER);
		expect(inspect(caught, { depth: null })).toContain(
			`originalMessage: 'refused row Grocery ${MARKER}'`
		);

		expect(loggableError(caught)).toEqual({ name: 'PrismaClientKnownRequestError', code: 'P2003' });
	});

	it('drops the message of a validation error, which quotes the arguments of the failed call', () => {
		const caught = new PrismaClientValidationError(`Argument \`label\`: "Grocery ${MARKER}"`, {
			clientVersion: '7'
		});

		expect(loggableError(caught)).toEqual({ name: 'PrismaClientValidationError' });
	});

	it('keeps the message of an error the application wrote for the operator', () => {
		// The boot report naming a missing variable is the reason this class exists: replacing it with
		// a class name would cost an operator a boot per variable, which assertConfigured.ts records.
		const caught = new OperatorFacingError('BOOTSTRAP_TOKEN is required');

		expect(loggableError(caught)).toEqual({
			name: 'OperatorFacingError',
			message: 'BOOTSTRAP_TOKEN is required'
		});
	});

	// #2023: the two sentences `pg` has for a connection that did not come in time carry no code, and
	// « Error » alone tells an operator nothing.
	it.each([
		'timeout exceeded when trying to connect',
		'Connection terminated due to connection timeout'
	])("gives a code to the PostgreSQL driver's « %s »", (message) => {
		expect(loggableError(new Error(message))).toEqual({ name: 'Error', code: 'ETIMEDOUT' });
	});

	it('drops a code that is not a short upper-case token, because a code can be assigned anything', () => {
		const caught = Object.assign(new Error('x'), { code: `Grocery ${MARKER}` });

		expect(loggableError(caught)).toEqual({ name: 'Error' });
	});

	// Found by #816's contradiction pass: a twelve-character cap refused Node's own longer codes. The
	// error is one the runtime throws, not one built here.
	it('keeps the code of an error Node itself throws, which can be longer than twelve characters', () => {
		const caught = (() => {
			try {
				Buffer.alloc(-1);
			} catch (thrown) {
				return thrown;
			}
		})();

		expect(loggableError(caught)).toEqual({ name: 'RangeError', code: 'ERR_OUT_OF_RANGE' });
	});

	it('replaces a name that is not an identifier, because a name can be assigned anything too', () => {
		const caught = new Error('x');
		caught.name = `Grocery ${MARKER}`;

		expect(loggableError(caught)).toEqual({ name: 'Error' });
	});

	it('names only the type of a thrown value that is not an Error', () => {
		expect(loggableError(`Grocery ${MARKER}`)).toEqual({ name: 'string' });
		expect(loggableError({ message: MARKER })).toEqual({ name: 'object' });
		expect(loggableError(undefined)).toEqual({ name: 'undefined' });
	});
});

describe('describeErrorForLog', () => {
	it('writes the name and the code, and never the message, of a database error', () => {
		expect(describeErrorForLog(prismaErrorQuotingARow())).toBe(
			'PrismaClientKnownRequestError(P2003)'
		);
	});

	it("writes an operator-facing error's message after its name", () => {
		expect(describeErrorForLog(new OperatorFacingError('lock timed out'))).toBe(
			'OperatorFacingError: lock timed out'
		);
	});

	it('writes a bare name when there is no code', () => {
		expect(describeErrorForLog(new RangeError(MARKER))).toBe('RangeError');
	});
});

describe('crashSite', () => {
	const withStack = (message: string, frames: string[]) => {
		const caught = new Error(message);
		caught.stack = [`Error: ${message}`, ...frames.map((frame) => `    at ${frame}`)].join('\n');
		return caught;
	};

	it('names the file and line of an error the runtime really threw, innermost first', () => {
		const caught = (() => {
			try {
				Buffer.alloc(-1);
			} catch (thrown) {
				return thrown;
			}
		})();

		expect(crashSite(caught)).toMatch(/^node:buffer:\d+:\d+ < errors\.spec\.ts:\d+:\d+ < /);
	});

	it('keeps a path from the application down, never the directory it is installed in', () => {
		expect(
			crashSite(
				withStack('x', [
					'close (node:internal/fs/promises:221:15)',
					'async file:///srv/margaux/build/budget/build/server/chunks/storage-D1.js:12:34',
					'Object.<anonymous> (/srv/margaux/My apps/node_modules/pg/lib/client.js:5:6)',
					'new Pool (D:\\margaux\\node_modules\\@prisma\\client\\runtime\\client.js:7:8)',
					'file:///srv/margaux/budget/.svelte-kit/output/server/index.js:9:10',
					'run (/srv/build/margaux/boot.mjs:3:4)'
				])
			)
		).toBe(
			[
				'node:internal/fs/promises:221:15',
				'build/server/chunks/storage-D1.js:12:34',
				'node_modules/pg/lib/client.js:5:6',
				'node_modules/@prisma/client/runtime/client.js:7:8',
				'.svelte-kit/output/server/index.js:9:10',
				'boot.mjs:3:4'
			].join(' < ')
		);
	});

	it('leaves out the function names and what names no file', () => {
		expect(
			crashSite(
				withStack('x', [
					`${MARKER} [as ${MARKER}] (/app/build/server/index.js:1:2)`,
					'async Promise.all (index 0)',
					`eval (eval at ${MARKER} (/app/build/server/index.js:1:2), <anonymous>:1:1)`,
					'Array.map (<anonymous>)'
				])
			)
		).toBe('build/server/index.js:1:2');
	});

	it('takes nothing from the message, even one written like a stack', () => {
		const forged = `refused\n    at Grocery (/app/build/${MARKER}.js:1:2)\n    at x (${MARKER}.js:4:5)`;
		expect(crashSite(withStack(forged, ['run (/app/build/server/index.js:1:2)']))).toBe(
			'build/server/index.js:1:2'
		);
	});

	it('says nothing when the message is no longer the one the stack was written with', () => {
		// The two cannot be told apart any more, so the stack may hold any text.
		const caught = withStack(`refused\n    at x (${MARKER}.js:4:5)`, ['run (/app/build/a.js:1:2)']);
		caught.message = 'another';
		expect(crashSite(caught)).toBeUndefined();
		caught.message = '';
		expect(crashSite(caught)).toBeUndefined();
	});

	it.each([
		['cut down to a piece of itself', `a: b\n    at x (${MARKER}.js:4:5)`, 'b'],
		['emptied, when it began with a line break', `\n    at x (${MARKER}.js:4:5)`, '']
	])('says nothing when the message was %s', (_, message, after) => {
		const caught = withStack(message, ['run (/app/build/server/a.js:1:2)']);
		caught.message = after;
		expect(crashSite(caught)).toBeUndefined();
	});

	it('never throws, since it runs as the server stops', () => {
		const caught = Object.defineProperty(new Error('x'), 'stack', {
			get() {
				throw new Error(MARKER);
			}
		});
		expect(crashSite(caught)).toBeUndefined();
	});

	// What Node raises when a file left open is garbage collected, the first suspect of #1833:
	// measured on 26.15.1, its stack is the message alone, which holds the path of the file.
	it('says « none » for an error Node raised outside any code, and not its message', () => {
		const message = `closed during garbage collection. File descriptor: 20 (/data/${MARKER})`;
		expect(crashSite(withStack(message, []))).toBe('none');
	});

	it('names the place of an error thrown with no message', () => {
		// As V8 writes it, measured on Node 26.15.1; Vitest's own stacks have « Error:  » there.
		const caught = Object.assign(new Error(), {
			stack: 'Error\n    at run (/app/build/server/a.js:1:2)'
		});
		expect(crashSite(caught)).toBe('build/server/a.js:1:2');
	});

	it.each([
		['a value that is not an Error', { stack: `    at x (${MARKER}.js:1:2)` }],
		['an error with no stack', Object.assign(new Error('x'), { stack: undefined })],
		['a message written for the operator', new OperatorFacingError('BOOTSTRAP_TOKEN is required')]
	])('says nothing for %s', (_, caught) => {
		expect(crashSite(caught)).toBeUndefined();
	});

	it('stays under the length a log value may have, on whole frames', () => {
		const long = `/app/build/${'a'.repeat(150)}.js:1:2`;
		const site = crashSite(
			withStack(
				'x',
				Array.from({ length: 40 }, () => long)
			)
		)!;
		expect([site.length <= MAX_CRASH_SITE_LENGTH, site.endsWith('.js:1:2')]).toEqual([true, true]);
	});
});
