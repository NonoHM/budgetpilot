/**
 * The FOLDED header names a `generic` or designated file may declare its currency under.
 *
 * ONE definition, here so the designation screen reads the same list (#1573): `generic.ts` and
 * `mapped.ts` each carried a copy until #600, and `generic.ts`'s docstring still carries the reason
 * the column exists at all. `currencyDeclaration.ts` re-exports it.
 */
export const CURRENCY_COLUMNS = ['currency', 'devise'] as const;
