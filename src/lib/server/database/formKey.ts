import { error } from '@sveltejs/kit';
import * as m from '$lib/paraglide/messages';
import type { TransactionClient } from '$lib/server/auth';
import { prisma } from '$lib/server/db';
import {
	addedByKey,
	findKey,
	keepAdded,
	KeyReused,
	runOnce,
	sha256,
	type Added
} from './idempotency';
import { withMemberLock } from './memberTransaction';
import { isTransientWriteConflict } from './upsert';

const KEY = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export interface SentForm {
	/** What `FormKey.svelte` posts. None from a page opened before it existed: stored each time. */
	key: string | undefined;
	kind: 'transaction' | 'savings-goal';
	/** What was typed, as it was sent. */
	fields: object;
}

/**
 * Adds what a form holds, once for the key it was opened with (#1750): when the answer to the first
 * was lost, the second finds what that one stored. Sent again with other values, or once the row was
 * deleted, it is refused: saying « saved » would be false.
 *
 * `prepare` checks the fields and reads what the write needs; it is not run for a key already known,
 * because it can create the category that was typed.
 */
export async function addOnceFromForm(
	userId: string,
	{ key, kind, fields }: SentForm,
	prepare: () => Promise<(db: TransactionClient, keyId?: string) => Promise<Added>>
): Promise<{ id: string; added: boolean }> {
	if (key === undefined) {
		return { id: keepAdded(await (await prepare())(prisma)).result, added: true };
	}
	if (!KEY.test(key)) throw error(400, m.error_generic_description());

	const request = {
		userId,
		// A header holds no line break, so no key of the API gives the same hash.
		keyHash: sha256(`form\n${key}`),
		requestHash: sha256(`FORM ${kind}\n${JSON.stringify(fields)}`),
		tokenName: ''
	};
	const write = (await findKey(prisma, userId, request.keyHash)) ? null : await prepare();

	try {
		const { result, isFirst } = await withMemberLock(
			userId,
			(tx) =>
				runOnce<string | null>(
					tx,
					request,
					async (keyId) => {
						// Known a moment ago, forgotten since: what it added is long gone.
						if (!write) throw new KeyReused();
						return keepAdded(await write(tx, keyId));
					},
					(keyId, before) => addedByKey(tx, userId, keyId, before)
				),
			isTransientWriteConflict
		);
		if (result === null) throw new KeyReused();
		return { id: result, added: isFirst };
	} catch (caught) {
		if (caught instanceof KeyReused) throw error(409, m.form_error_already_saved());
		throw caught;
	}
}
