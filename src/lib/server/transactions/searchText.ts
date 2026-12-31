// Relative, `.ts`-suffixed import: `database/client.ts` reaches this, and plain Node runs that for
// the maintenance scripts with no Vite resolution and no `$lib` alias.
import { normalizeForMatch } from '../../domain/normalize.ts';

/**
 * The three characters LIKE gives a meaning to. Prisma writes a `contains` as LIKE '%…%' and escapes
 * nothing, so « 100% » would find « 100 euros ». Each stands as a private-use character instead, on
 * both sides of the comparison, which no engine reads as anything but itself.
 */
const STAND_INS: Record<string, string> = { '%': '\uE000', _: '\uE001', '\\': '\uE002' };

/**
 * A label, or the text searched in it, in the form `Transaction.labelFolded` holds (#1904): one
 * contains the other in the database when it does after `normalizeForMatch` in JavaScript. The one
 * exception is a label that holds a stand-in itself, which no bank writes.
 *
 * Stored and rebuilt: a change here leaves every stored row in the old form, so it needs a new
 * column or a pass that rewrites them all.
 */
export function foldForSearch(text: string): string {
	return normalizeForMatch(text).replace(/[%_\\]/g, (character) => STAND_INS[character]);
}
