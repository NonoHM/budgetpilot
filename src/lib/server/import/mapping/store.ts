import { SETTINGS } from '$lib/server/env/settings';
import { rememberedMappingView } from '$lib/domain/rememberedMapping';
import { prisma } from '$lib/server/db';
import { namedPage } from '$lib/server/database/longList';
import { readOperatorBound, reportBoundDeparture } from '$lib/server/env/operatorBound';
import { candidateFingerprints } from './fingerprint';
import {
	boundedColumnName,
	validateColumnMapping,
	type ColumnMappingInput,
	type ColumnMappingRefusal
} from './model';
import { OperatorFacingError } from '$lib/server/operatorFacingError';
import {
	amountSignFields,
	layersKeyOf,
	type ColumnMappingLayers,
	type KeptAmountSign
} from './layers';

/**
 * The most column mappings one user may hold.
 *
 * Every distinct header shape a user uploads creates a row, and nothing removes one on its own. The
 * three paths that delete a mapping are the user's own choice (the Settings « Colonnes mémorisées »
 * list, through `deleteColumnMapping`), a backup restore replacing the user's mappings with the
 * backup's, and deleting the account (the `User` relation cascades). So an upload loop of files
 * differing by one character in one header would otherwise create unlimited rows. A minimal valid
 * CSV is a few dozen bytes against a 256 000 byte cap, and the import rate limit
 * (`IMPORT_RATE_LIMIT_MAX_ATTEMPTS`) bounds how fast rows arrive, not how many accumulate.
 *
 * **Refused rather than evicted.** Silently dropping the oldest mapping means a user's regular
 * bank stops being recognised because they once imported twenty odd files, which is the same
 * silent failure one level up from the one this prevents.
 *
 * 50 against a realistic ceiling of about fifteen: five banks, three format changes each.
 *
 * **The escape hatch is the Settings list, and the refusal names it.** A cap with no way to free a
 * row is a permanent block: a refusal telling someone they can never import a new bank again, with
 * no next step, is worse than the cap it enforces. #326 shipped that list and `deleteColumnMapping`,
 * and the import page's cap-reached banner links to Settings (« Supprimez-en une dans Paramètres »).
 * **Do not raise this number instead of pointing a user at that list.**
 */
export const COLUMN_MAPPINGS_PER_USER_DEFAULT = SETTINGS.COLUMN_MAPPINGS_PER_USER.default;

/**
 * Above this the cap stops being a cap. No measurement chose 500 (#327 introduced it without one):
 * it is ten times the default, and a user who reaches it frees rows one at a time in Settings.
 */
export const COLUMN_MAPPINGS_PER_USER_CEILING = SETTINGS.COLUMN_MAPPINGS_PER_USER.max;

export const COLUMN_MAPPINGS_PER_USER_ENV = 'COLUMN_MAPPINGS_PER_USER';

/**
 * Reads the configured cap, or throws. Same contract as `resolveBackupMaxJsonNodes` and
 * `resolveCsvMaxColumns`: read per call, refused rather than clamped above the ceiling, so that a
 * bound you set is the bound that runs.
 */
export function resolveColumnMappingsPerUser(): number {
	const cap = readOperatorBound({
		name: COLUMN_MAPPINGS_PER_USER_ENV,
		fallback: COLUMN_MAPPINGS_PER_USER_DEFAULT,
		purpose: 'It bounds how many remembered column mappings one user may hold.'
	});

	if (cap > COLUMN_MAPPINGS_PER_USER_CEILING) {
		throw new OperatorFacingError(
			`${COLUMN_MAPPINGS_PER_USER_ENV}=${cap} is above the hard ceiling of ${COLUMN_MAPPINGS_PER_USER_CEILING}. It bounds how many column mappings one user may hold, and nothing removes one automatically. The value is refused rather than clamped so that a bound you set is the bound that runs.`
		);
	}

	return cap;
}

/**
 * Boot check, registered in `ENVIRONMENT_CHECKS` (`server/env/assertConfigured.ts`), the collector
 * `init` in `hooks.server.ts` awaits before the server listens. Refuses to start on an out-of-range
 * value, and reports any departure from the default.
 *
 * At boot rather than on first use, which is where `resolveColumnMappingsPerUser` would otherwise
 * surface it: an operator typo would then appear as one user's import failing, months later, with
 * a message about a limit rather than about their configuration.
 */
export function assertColumnMappingCapConfigured(): void {
	const cap = resolveColumnMappingsPerUser();
	// No honest minimum: a lowered cap refuses nothing that already works, it stops remembering.
	reportBoundDeparture(COLUMN_MAPPINGS_PER_USER_ENV, cap, COLUMN_MAPPINGS_PER_USER_DEFAULT, false);
}

export type SaveColumnMappingResult =
	| { ok: true; id: string }
	| { ok: false; reason: ColumnMappingRefusal | { code: 'cap-reached'; max: number } };

/**
 * The mapping remembered for this file's header shape, or null.
 *
 * ALWAYS scoped by `userId`, and both candidate fingerprints are looked up in one query because
 * the caller does not yet know whether the remembered mapping matched by name or by position. A
 * fingerprint is derived from a bank's PUBLIC column names, so every user of that bank shares one:
 * a lookup without `userId` would read another user's configuration, and that is not a rare
 * collision but the designed behaviour of the key.
 */
export async function readColumnMapping(userId: string, headers: string[]) {
	const [byName, byPosition] = candidateFingerprints(headers);
	return prisma.columnMapping.findFirst({
		where: { userId, fingerprint: { in: [byName, byPosition] } }
	});
}

/** `most`: where to stop counting. The cap on a save counts them all. */
export async function countColumnMappings(userId: string, most?: number): Promise<number> {
	return prisma.columnMapping.count({ where: { userId }, take: most });
}

/**
 * Writes a mapping, or refuses with a reason.
 *
 * Every column name goes through `boundedColumnName` HERE rather than at the caller, so no write
 * path can store an unbounded cell from a user's file. The validator runs here for the same
 * reason: this and `assertReferentialIntegrity` are the two write paths, and they share one
 * predicate rather than two that agree today.
 */
export async function saveColumnMapping(
	userId: string,
	fingerprint: string,
	input: ColumnMappingInput,
	/** Required, so the compiler names every writer: `columnMappingLayers`, or `UNKNOWN_LAYERS`. */
	layers: ColumnMappingLayers,
	/**
	 * The sign answer the parse APPLIED for this save and the account it landed in (#1294), or null.
	 * Required for the same reason as `layers`. Null whenever the parse applied none, so an answer is
	 * never kept from a file whose own signs decided it.
	 */
	keptSign: KeptAmountSign | null
): Promise<SaveColumnMappingResult> {
	const bounded: ColumnMappingInput = {
		...input,
		dateColumn: input.dateColumn === null ? null : boundedColumnName(input.dateColumn),
		labelColumn: input.labelColumn === null ? null : boundedColumnName(input.labelColumn),
		amountColumn: input.amountColumn === null ? null : boundedColumnName(input.amountColumn),
		categoryColumn: input.categoryColumn === null ? null : boundedColumnName(input.categoryColumn)
	};

	const verdict = validateColumnMapping(bounded);
	if (!verdict.ok) return { ok: false, reason: verdict.reason };

	// Counted BEFORE the write and only when this fingerprint is new: replacing a mapping the user
	// already has must never be refused for being one too many, or correcting a designation would
	// become impossible at exactly the moment the cap is reached.
	const existing = await prisma.columnMapping.findUnique({
		where: { userId_fingerprint: { userId, fingerprint } },
		select: { id: true }
	});
	if (!existing) {
		const max = resolveColumnMappingsPerUser();
		if ((await countColumnMappings(userId)) >= max) {
			return { ok: false, reason: { code: 'cap-reached', max } };
		}
	}

	// The key over exactly what is written, the kept answer included (#1294).
	const sign = amountSignFields(keptSign);
	const layersKey = layersKeyOf({ ...bounded, ...sign });
	const saved = await prisma.columnMapping.upsert({
		where: { userId_fingerprint: { userId, fingerprint } },
		update: { ...bounded, ...layers, ...sign, layersKey },
		create: { userId, fingerprint, ...bounded, ...layers, ...sign, layersKey },
		select: { id: true }
	});
	return { ok: true, id: saved.id };
}

/** Records that a mapping was used, for the recap sentence. Scoped, like every other read here. */
export async function recordColumnMappingUse(userId: string, id: string): Promise<void> {
	await prisma.columnMapping.updateMany({
		where: { id, userId },
		data: { useCount: { increment: 1 }, lastUsedAt: new Date() }
	});
}

/**
 * One page of the correspondances one user holds, newest first, with how many imports still point at
 * each.
 *
 * `importBatchCount` is what the confirmation needs: deleting a mapping sets those batches'
 * `columnMappingId` to NULL (`onDelete: SetNull`), so their « Voir les colonnes » row on
 * `/imports` stops being offered. The transactions are untouched and the batch is untouched — but
 * an old row shows LESS than it did, and a confirmation that does not say so is a surprise the
 * user cannot undo.
 *
 * Ordered by `createdAt` rather than `lastUsedAt`: a mapping that has never been used has a null
 * `lastUsedAt`, and the row a user most wants to delete is often exactly that one.
 */
export async function columnMappingsPage(
	userId: string,
	asked: { search: string; page: string | null }
) {
	const orderBy = [{ createdAt: 'desc' as const }, { id: 'asc' as const }];
	const named = { dateColumn: true, labelColumn: true, amountColumn: true, categoryColumn: true };
	return namedPage(asked, {
		count: (most) => countColumnMappings(userId, most),
		names: () =>
			prisma.columnMapping.findMany({
				where: { userId },
				orderBy,
				select: { id: true, ...named }
			}),
		textsOf: (row) => [row.labelColumn, row.dateColumn, row.amountColumn, row.categoryColumn],
		read: async (among, window) => {
			const mappings = await prisma.columnMapping.findMany({
				where: { userId, ...among },
				orderBy,
				...window,
				select: {
					id: true,
					matchBy: true,
					...named,
					dateIndex: true,
					labelIndex: true,
					amountIndex: true,
					categoryIndex: true,
					columnCount: true,
					useCount: true,
					lastUsedAt: true,
					createdAt: true
				}
			});
			const batches = await prisma.importBatch.groupBy({
				by: ['columnMappingId'],
				where: { userId, columnMappingId: { in: mappings.map(({ id }) => id) } },
				_count: { _all: true }
			});
			const countOf = new Map(
				batches.map(({ columnMappingId, _count }) => [columnMappingId, _count._all])
			);
			// Shaped here rather than in the markup: whether a row can name its columns is a property of
			// the stored record, and a positional mapping has none to name.
			return mappings.map((mapping) =>
				rememberedMappingView({ ...mapping, importBatchCount: countOf.get(mapping.id) ?? 0 })
			);
		}
	});
}

export type DeleteColumnMappingResult = 'deleted' | 'not-found';

/**
 * Forgets one correspondance. The user's own, or nothing at all.
 *
 * ## The scoping is the security control, and it is a `deleteMany` for that reason
 *
 * ASVS 5.0 V8.1.1: an object reference arriving from a client is authorised against the caller,
 * never trusted. `delete({ where: { id } })` would delete BY PRIMARY KEY ALONE — any user's row,
 * for anyone who can guess or observe a cuid. `deleteMany` takes a composite filter, so `userId`
 * is part of the statement the database executes rather than a check performed beside it, and
 * there is no window between the two.
 *
 * A row belonging to someone else is reported as `not-found`, identically to a row that never
 * existed. Distinguishing them would answer "does this id exist" for an id the caller does not
 * own, which is the enumeration oracle the scoping exists to close. `recordColumnMappingUse`
 * above already uses the same `updateMany` shape for the same reason.
 *
 * ## What this deliberately does NOT touch
 *
 * Transactions imported through the mapping, and the batches that produced them. The relation is
 * `onDelete: SetNull` precisely so that forgetting an answer cannot delete the history — the
 * acceptance in #326 names it: « Removing a mapping leaves every transaction it ever produced in
 * place, asserted rather than assumed. » The database performs the nulling; no code here does it,
 * and `store.db-smoke.ts` asserts the outcome on every engine rather than trusting the schema.
 */
export async function deleteColumnMapping(
	userId: string,
	id: string
): Promise<DeleteColumnMappingResult> {
	const { count } = await prisma.columnMapping.deleteMany({ where: { id, userId } });
	return count > 0 ? 'deleted' : 'not-found';
}
