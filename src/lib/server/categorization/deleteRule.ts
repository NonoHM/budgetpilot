import type { TransactionClient } from '$lib/server/auth';
import { pruneOrphanTagsWithin } from '$lib/server/tags/service';

/**
 * Deletes a rule, for the page and the API (#1804), with the tags that only it carried, as an edit
 * does. Null when the rule is not this member's, else how many tags went. The caller logs both once its
 * transaction has committed.
 */
export async function deleteRuleWithin(
	tx: TransactionClient,
	userId: string,
	id: string
): Promise<number | null> {
	// Read before the cascade takes the links.
	const links = await tx.categoryRuleTag.findMany({
		where: { ruleId: id, rule: { userId } },
		select: { tagId: true }
	});
	const { count } = await tx.categoryRule.deleteMany({ where: { id, userId } });
	if (count === 0) return null;
	if (links.length === 0) return 0;
	return pruneOrphanTagsWithin(
		tx,
		userId,
		links.map(({ tagId }) => tagId)
	);
}
