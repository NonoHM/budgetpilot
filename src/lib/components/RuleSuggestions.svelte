<script lang="ts">
	import { sectionTitle } from '$lib/styles';
	import { tick } from 'svelte';
	import { focusNeighbour } from '$lib/focus';
	import { rowLeave } from '$lib/motion';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import Button from '$lib/components/Button.svelte';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import type { RuleSuggestion } from '$lib/domain/ruleSuggestions';

	/**
	 * Rules suggested from the member's corrections, on /rules (#1521). Each form posts only the
	 * text: the server matches it against the member's own suggestions, recomputed, before a write.
	 */
	let { suggestions }: { suggestions: readonly RuleSuggestion[] } = $props();

	type Action = 'acceptSuggestion' | 'dismissSuggestion';
	let busy = $state<{ matchText: string; action: Action } | null>(null);
	const submit =
		(matchText: string, action: Action) =>
		({ formElement }: { formElement: HTMLElement }) => {
			const refocus = focusNeighbour(formElement.closest('li'));
			busy = { matchText, action };
			return async ({ update }: { update: () => Promise<void> }) => {
				const held = document.activeElement;
				try {
					await update();
				} finally {
					busy = null;
					await tick();
					refocus(held);
				}
			};
		};
	const loading = (matchText: string, action: Action) =>
		busy?.matchText === matchText && busy.action === action;
</script>

{#if suggestions.length > 0}
	<section
		class="rounded-xl border border-zinc-200 bg-zinc-50 p-4"
		aria-label={m.rules_suggestions_heading()}
		data-testid="rule-suggestions"
	>
		<h2 class="{sectionTitle} text-zinc-900">{m.rules_suggestions_heading()}</h2>
		<ul class="mt-1 divide-y divide-zinc-200">
			{#each suggestions as suggestion (suggestion.matchText)}
				<li
					out:rowLeave={{ dealtWith: busy?.matchText === suggestion.matchText }}
					class="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
				>
					<div class="min-w-0 text-sm">
						<p class="text-pretty break-words text-zinc-900">
							{m.transactions_rule_offer_question({
								text: suggestion.matchText,
								category: categoryDisplayName(suggestion.category)
							})}
						</p>
						<p class="text-zinc-500">{m.rules_suggestions_count({ count: suggestion.count })}</p>
					</div>
					<div class="flex shrink-0 gap-2">
						<form
							method="POST"
							action="?/acceptSuggestion"
							use:enhance={submit(suggestion.matchText, 'acceptSuggestion')}
						>
							<input type="hidden" name="matchText" value={suggestion.matchText} />
							<Button
								type="submit"
								variant="secondary"
								size="sm"
								class="max-lg:min-h-12"
								loading={loading(suggestion.matchText, 'acceptSuggestion')}
								disabled={busy !== null}
							>
								{m.transactions_rule_offer_create()}
							</Button>
						</form>
						<form
							method="POST"
							action="?/dismissSuggestion"
							use:enhance={submit(suggestion.matchText, 'dismissSuggestion')}
						>
							<input type="hidden" name="matchText" value={suggestion.matchText} />
							<Button
								type="submit"
								variant="ghost"
								size="sm"
								class="max-lg:min-h-12"
								loading={loading(suggestion.matchText, 'dismissSuggestion')}
								disabled={busy !== null}
							>
								{m.transactions_ignore()}
							</Button>
						</form>
					</div>
				</li>
			{/each}
		</ul>
	</section>
{/if}
