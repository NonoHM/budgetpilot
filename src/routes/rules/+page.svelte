<script lang="ts">
	import type { ActionData, PageData } from './$types';
	import { enhance } from '$lib/forms/enhance';
	import type { SubmitFunction } from '$app/forms';
	import Modal from '$lib/components/Modal.svelte';
	import ConfirmDialog from '$lib/components/ConfirmDialog.svelte';
	import Button from '$lib/components/Button.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import Combobox from '$lib/components/ui/Combobox.svelte';
	import Switch from '$lib/components/Switch.svelte';
	import IconButton from '$lib/components/ui/IconButton.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import SearchBar from '$lib/components/ui/SearchBar.svelte';
	import RowActions from '$lib/components/ui/RowActions.svelte';
	import ListCard from '$lib/components/ui/ListCard.svelte';
	import {
		cardBase,
		headerAction,
		headerActionPair,
		headerActions,
		inputBase,
		tableHead,
		pageShell,
		pageTitle
	} from '$lib/styles';
	import Badge from '$lib/components/ui/Badge.svelte';
	import TagPicker from '$lib/components/ui/TagPicker.svelte';
	import TagChips from '$lib/components/ui/TagChips.svelte';
	import RuleSuggestions from '$lib/components/RuleSuggestions.svelte';
	import { isTagColorToken, type TagColorToken } from '$lib/domain/tags';
	import { RULE_CONDITION_ANY as ANY } from '$lib/domain/ruleConditions';
	import { formatCents } from '$lib/domain/budget';
	import { toInputValue } from '$lib/domain/money';
	import { getLocale } from '$lib/paraglide/runtime';
	import EmptyState from '$lib/components/ui/EmptyState.svelte';
	import { categoryDisplayName } from '$lib/domain/categoryLabels';
	import { natureLabel } from '$lib/domain/natureLabels';
	import { isTransactionNature } from '$lib/domain/transaction';
	import * as m from '$lib/paraglide/messages';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	type Rule = PageData['rules'][number];

	let searchRules = $state('');
	// #1295: about 160 predefined rules filled 30 screens at 390; the member's own lead.
	let showDefaults = $state(false);
	let createRuleOpen = $state(false);
	let editingRule: Rule | null = $state(null);
	let deleteRuleId: string | null = $state(null);
	let applyConfirmOpen = $state(false);
	let applyPastSubmitting = $state(false);
	let ruleIsRegex = $state(false);
	let targetCategoryValue = $state('');
	let ruleTagNames: string[] = $state([]);
	// Set when the dialog opens, then the member's: an `open={...}` expression is re-applied on any
	// re-render and folded the section away mid-form.
	let conditionsOpen = $state(false);
	let desktopToggleForms: Record<string, HTMLFormElement> = {};
	let mobileToggleForms: Record<string, HTMLFormElement> = {};
	let optimisticEnabled: Record<string, boolean> = $state({});
	let restoreDefaultsSubmitting = $state(false);
	let ruleFormSubmitting = $state(false);
	let applySubmitting = $state(false);
	let deleteSubmitting = $state(false);

	const targetCategoryOptions = $derived.by(() => {
		const options = data.categories.map((c) => ({
			value: c.name,
			label: categoryDisplayName(c.name)
		}));
		const currentTarget = editingRule?.targetCategory;
		if (currentTarget && !data.categories.some((c) => c.name === currentTarget)) {
			options.push({ value: currentTarget, label: categoryDisplayName(currentTarget) });
		}
		return options;
	});

	function effectiveEnabled(rule: Rule): boolean {
		return rule.id in optimisticEnabled ? optimisticEnabled[rule.id] : rule.enabled;
	}

	function handleToggleSubmit(rule: Rule): SubmitFunction {
		// `rule` is only captured once at mount (use:enhance has no Svelte-side
		// update() method): never re-read rule.enabled here, it would stay
		// frozen on its initial value after the first toggle. The up-to-date
		// value is already in formData (hidden input reactively bound in
		// the template), so we just read it back as-is.
		return ({ formData }) => {
			const newEnabled = formData.get('enabled') === 'true';
			optimisticEnabled[rule.id] = newEnabled;
			return async ({ update }) => {
				await update();
				delete optimisticEnabled[rule.id];
			};
		};
	}

	const tagOptions = $derived(
		data.tags.map((tag) => ({
			id: tag.id,
			name: tag.name,
			colorToken: (isTagColorToken(tag.colorToken) ? tag.colorToken : 'clay') as TagColorToken
		}))
	);
	const tagById = $derived(new Map(tagOptions.map((tag) => [tag.id, tag])));
	const accountById = $derived(new Map(data.accounts.map((account) => [account.id, account])));

	/** Why a rule with its switch on does not run; null when it does. */
	function pausedCopy(rule: Rule): { reason: string; hint: string } | null {
		if (rule.unknownDirection) {
			return {
				reason: m.rules_unknown_direction_reason(),
				hint: m.rules_unknown_direction_hint()
			};
		}
		if (rule.paused) return { reason: m.rules_paused_reason(), hint: m.rules_paused_hint() };
		return null;
	}

	function hasConditions(rule: Rule | null): boolean {
		return (
			rule !== null &&
			(rule.accountId !== null ||
				rule.direction !== null ||
				rule.amountMinMinor !== null ||
				rule.amountMaxMinor !== null)
		);
	}

	function amountInput(rule: Rule | null, minor: number | null): string {
		if (!rule || minor === null || rule.amountCurrency === null || rule.amountExponent === null)
			return '';
		return toInputValue(
			{ minorUnits: minor, currency: rule.amountCurrency, exponent: rule.amountExponent },
			getLocale()
		);
	}

	/** One line: the account, the direction, the amount range. Empty for a rule with none. */
	function conditionsSummary(rule: Rule): string {
		const parts: string[] = [];
		if (rule.accountId !== null) parts.push(accountById.get(rule.accountId)?.name ?? '');
		if (rule.direction === 'debit') parts.push(m.import_designate_amount_sign_out());
		if (rule.direction === 'credit') parts.push(m.import_designate_amount_sign_in());
		if (rule.amountCurrency !== null && rule.amountExponent !== null) {
			const unit = { currency: rule.amountCurrency, exponent: rule.amountExponent };
			const fmt = (minor: number) => formatCents(minor, getLocale(), unit);
			const { amountMinMinor: min, amountMaxMinor: max } = rule;
			if (min !== null && max !== null)
				parts.push(m.rules_conditions_summary_amount_between({ min: fmt(min), max: fmt(max) }));
			else if (min !== null)
				parts.push(m.rules_conditions_summary_amount_from({ amount: fmt(min) }));
			else if (max !== null) parts.push(m.rules_conditions_summary_amount_to({ amount: fmt(max) }));
		}
		return parts.filter(Boolean).join(' · ');
	}

	function ruleTagChips(rule: Rule) {
		return rule.tagIds
			.map((id) => tagById.get(id))
			.filter((tag) => tag !== undefined)
			.map((tag) => ({ key: tag.id, name: tag.name, colorToken: tag.colorToken }));
	}

	function openCreateRuleModal() {
		ruleIsRegex = false;
		targetCategoryValue = '';
		ruleTagNames = [];
		conditionsOpen = false;
		createRuleOpen = true;
	}

	function openEditRuleModal(rule: Rule) {
		ruleIsRegex = rule.isRegex;
		targetCategoryValue = rule.targetCategory;
		ruleTagNames = ruleTagChips(rule).map((tag) => tag.name);
		conditionsOpen = hasConditions(rule);
		editingRule = rule;
	}

	let filteredRules = $derived(
		data.rules
			// A search reaches the predefined rules too: « why did this get that category? ».
			.filter((r) => showDefaults || searchRules.trim() !== '' || r.defaultRuleKey === null)
			.filter(
				(r) =>
					searchRules.trim() === '' ||
					r.name.toLowerCase().includes(searchRules.toLowerCase()) ||
					r.matchText.toLowerCase().includes(searchRules.toLowerCase()) ||
					r.targetCategory.toLowerCase().includes(searchRules.toLowerCase())
			)
	);

	function formatNatureLabel(nature: string | null) {
		return nature && isTransactionNature(nature) ? natureLabel(nature) : m.categories_nature_none();
	}

	function closeRuleModal() {
		createRuleOpen = false;
		editingRule = null;
		targetCategoryValue = '';
	}
</script>

<svelte:head>
	<title>{m.rules_page_title()}</title>
</svelte:head>

<main class={pageShell}>
	<section class="mx-auto max-w-6xl space-y-4">
		{#if form?.error}
			<AlertBanner variant="error">{form.error}</AlertBanner>
		{/if}
		{#if form?.success}
			{@const edited = form.editedRule}
			{#key form}
				<!-- #1619: an edit reaches the rows the rule already filed only when asked, in one tap. The
				     button sits in the sentence and posts the form below through its `form` attribute: a
				     form cannot sit inside the banner's paragraph, and a side slot squeezed the message
				     to one word a line at 390. -->
				<AlertBanner variant="success" autoDismissMs={edited?.pastCount ? Infinity : undefined}>
					{form.success}
					{#if edited?.pastCount}
						<button
							type="submit"
							form="rule-apply-past"
							disabled={applyPastSubmitting}
							data-testid="rule-apply-past"
							class="inline rounded font-semibold underline underline-offset-2 focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
						>
							{edited.pastCount === 1
								? m.rules_apply_past_one()
								: m.rules_apply_past_many({ count: edited.pastCount })}
						</button>
					{/if}
				</AlertBanner>
			{/key}
			{#if edited?.pastCount}
				<form
					id="rule-apply-past"
					method="POST"
					action="?/applyRuleToPast"
					class="hidden"
					use:enhance={() => {
						applyPastSubmitting = true;
						return async ({ update }) => {
							await update();
							applyPastSubmitting = false;
						};
					}}
				>
					<input type="hidden" name="ruleId" value={edited.id} />
					{#each edited.addedTagIds as tagId (tagId)}
						<input type="hidden" name="tagId" value={tagId} />
					{/each}
				</form>
			{/if}
		{/if}

		<!-- ============ DESKTOP (≥lg, unchanged) ============ -->
		<div class="hidden rounded-lg border border-zinc-200 bg-white lg:block">
			<div class="space-y-4 p-5">
				<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
					<div>
						<h1 class={pageTitle}>{m.rules_heading()}</h1>
						<p class="mt-1 text-sm text-zinc-500">
							{m.rules_subtitle()}
						</p>
					</div>
					<div class="flex shrink-0 items-center gap-2">
						{#if showDefaults}
							<form
								method="POST"
								action="?/restoreDefaults"
								use:enhance={() => {
									restoreDefaultsSubmitting = true;
									return async ({ update }) => {
										await update();
										restoreDefaultsSubmitting = false;
									};
								}}
							>
								<Button type="submit" variant="ghost" size="sm" loading={restoreDefaultsSubmitting}>
									{m.rules_restore_defaults()}
								</Button>
							</form>
						{/if}
						<Button href="/rules?preview=1" variant="secondary" size="sm">
							{m.rules_preview()}
						</Button>
						<Button
							type="button"
							variant="secondary"
							size="sm"
							onclick={() => (applyConfirmOpen = true)}
						>
							{m.rules_apply()}
						</Button>
						<Button type="button" size="sm" onclick={openCreateRuleModal}>{m.rules_new()}</Button>
					</div>
				</div>

				{#if data.preview}
					<div class="rounded-xl border border-zinc-200 bg-zinc-50 p-4">
						<p class="text-sm font-medium">
							{m.rules_preview_count({ count: data.preview.count })}
						</p>
						{#if data.preview.examples.length > 0}
							<div class="mt-3 overflow-x-auto">
								<table class="w-full min-w-[640px] text-left text-sm">
									<thead class={tableHead}>
										<tr>
											<th class="py-2 pr-4">{m.rules_preview_label()}</th>
											<th class="py-2 pr-4">{m.rules_preview_current()}</th>
											<th class="py-2 pr-4">{m.rules_preview_target()}</th>
											<th class="py-2">{m.rules_preview_rule()}</th>
										</tr>
									</thead>
									<tbody>
										{#each data.preview.examples as item (item.transactionId)}
											<tr class="border-b border-zinc-100 last:border-0">
												<td class="py-2 pr-4 font-mono text-xs">{item.labelPreview}</td>
												<td class="py-2 pr-4 text-zinc-600">
													{categoryDisplayName(item.currentCategory)}
												</td>
												<td class="py-2 pr-4">{categoryDisplayName(item.targetCategory)}</td>
												<td class="py-2 text-zinc-600">{item.ruleName}</td>
											</tr>
										{/each}
									</tbody>
								</table>
							</div>
						{/if}
					</div>
				{/if}

				<RuleSuggestions suggestions={data.suggestions} />

				<div class="flex flex-wrap items-center gap-3">
					<label for="search-rules" class="sr-only">{m.rules_search_label()}</label>
					<SearchBar
						id="search-rules"
						placeholder={m.rules_search_placeholder()}
						bind:value={searchRules}
						clearLabel={m.common_search_clear_aria()}
						wrapperClass="w-full max-w-sm"
						inputClass="placeholder:text-zinc-400"
					/>
					<label class="flex items-center gap-2 text-sm font-medium text-zinc-700">
						<Switch
							checked={showDefaults}
							ariaLabel={m.rules_toggle_show_defaults()}
							onchange={(v) => (showDefaults = v)}
						/>
						{m.rules_toggle_show_defaults()}
					</label>
				</div>

				{#if data.rules.length === 0}
					<EmptyState
						card={false}
						description={m.rules_empty()}
						ctaLabel={m.rules_create_first()}
						ctaVariant="secondary"
						onCtaClick={openCreateRuleModal}
					/>
				{:else if filteredRules.length === 0 && !showDefaults && searchRules.trim() === ''}
					<div class="flex flex-col items-start gap-2 py-6">
						<p class="text-sm text-zinc-600">{m.rules_defaults_hidden()}</p>
						<Button
							type="button"
							variant="secondary"
							size="sm"
							onclick={() => (showDefaults = true)}
						>
							{m.rules_toggle_show_defaults()}
						</Button>
					</div>
				{:else if filteredRules.length === 0}
					<div class="flex items-center gap-3 py-6">
						<p class="text-sm text-zinc-500">{m.rules_no_match()}</p>
						<Button
							type="button"
							variant="ghost"
							size="sm"
							class="underline underline-offset-2"
							onclick={() => (searchRules = '')}
						>
							{m.rules_clear_search()}
						</Button>
					</div>
				{:else}
					<div class="overflow-x-auto">
						<table class="w-full min-w-[760px] text-left text-sm">
							<thead class={tableHead}>
								<tr>
									<th class="py-2.5 pr-4">{m.rules_table_name()}</th>
									<th class="py-2.5 pr-4">{m.rules_table_match()}</th>
									<th class="py-2.5 pr-4">{m.rules_table_category()}</th>
									<th class="py-2.5 pr-4">{m.rules_table_nature()}</th>
									<th class="py-2.5 pr-4">{m.rules_table_status()}</th>
									<th class="sr-only py-2.5 text-right">{m.rules_table_actions()}</th>
								</tr>
							</thead>
							<tbody>
								{#each filteredRules as rule (rule.id)}
									{@const summary = conditionsSummary(rule)}
									{@const paused = pausedCopy(rule)}
									<tr class="border-b border-zinc-100 last:border-0 hover:bg-zinc-50">
										<td class="py-2.5 pr-4 font-medium">
											{rule.name}
											{#if rule.defaultRuleKey !== null}
												<Badge tone="neutral" shape="rounded">{m.rules_badge_default()}</Badge>
											{/if}
										</td>
										<td class="py-2.5 pr-4 text-xs text-zinc-600">
											<span class="font-mono">{rule.matchText}</span>
											{#if rule.isRegex}
												<Badge tone="neutral" shape="rounded">{m.rules_badge_regex()}</Badge>
											{/if}
											{#if summary}
												<span class="mt-0.5 block text-zinc-500">{summary}</span>
											{/if}
										</td>
										<!-- Tags sit with the category: both are what the rule gives, not when. -->
										<td class="py-2.5 pr-4">
											{categoryDisplayName(rule.targetCategory)}
											{#if rule.tagIds.length > 0}
												<div class="mt-1"><TagChips tags={ruleTagChips(rule)} size="sm" /></div>
											{/if}
										</td>
										<td class="py-2.5 pr-4 text-zinc-600">
											{formatNatureLabel(rule.targetNature)}
										</td>
										<td class="py-2.5 pr-4">
											<form
												method="POST"
												action="?/toggle"
												bind:this={desktopToggleForms[rule.id]}
												use:enhance={handleToggleSubmit(rule)}
												class="flex items-center gap-2"
											>
												<input type="hidden" name="id" value={rule.id} />
												<input
													type="hidden"
													name="enabled"
													value={effectiveEnabled(rule) ? 'false' : 'true'}
												/>
												<Switch
													checked={effectiveEnabled(rule)}
													ariaLabel={effectiveEnabled(rule)
														? m.rules_status_active()
														: m.rules_status_inactive()}
													onchange={() => desktopToggleForms[rule.id]?.requestSubmit()}
												/>
												<!-- The word only where it differs from the switch (#161): a paused rule's switch
												     stays on while the rule does not fire. Otherwise the switch says it, and
												     « Active » under « Status » repeated it (owner, #1295). -->
												{#if paused}
													<span class="text-xs font-medium text-zinc-500">
														{m.rules_status_paused()}
													</span>
												{/if}
											</form>
											<!-- Zinc, never rose: the user did nothing wrong, they deleted a category, which
											     is an ordinary thing to do. The plate settles this for the staged split
											     removal the same way. And the state carries a WORD above rather than relying
											     on the colour, so the reason here is an explanation, not the signal. -->
											{#if paused}
												<p class="mt-1 max-w-[22ch] text-xs text-zinc-500">
													{paused.reason}
												</p>
												<p class="mt-0.5 max-w-[22ch] text-xs text-zinc-400">
													{paused.hint}
												</p>
											{/if}
										</td>
										<td class="py-2.5 text-right">
											<RowActions
												name={rule.name}
												actions={[
													{
														label: m.common_edit(),
														icon: 'edit',
														onSelect: () => openEditRuleModal(rule)
													},
													{
														label: m.common_delete(),
														icon: 'delete',
														onSelect: () => (deleteRuleId = rule.id)
													}
												]}
											/>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				{/if}
			</div>
		</div>

		<!-- ============ MOBILE (<lg) ============ -->
		<div class="space-y-4 lg:hidden">
			<div>
				<h1 class={pageTitle}>{m.rules_heading()}</h1>
				<p class="mt-1 text-sm text-zinc-500">{m.rules_subtitle()}</p>
			</div>

			<div data-header-actions class={headerActions}>
				<Button type="button" class={headerAction} onclick={openCreateRuleModal}>
					{m.rules_new()}
				</Button>
				{#if showDefaults}
					<form
						method="POST"
						action="?/restoreDefaults"
						use:enhance={() => {
							restoreDefaultsSubmitting = true;
							return async ({ update }) => {
								await update();
								restoreDefaultsSubmitting = false;
							};
						}}
					>
						<Button
							type="submit"
							variant="secondary"
							class={headerAction}
							loading={restoreDefaultsSubmitting}
						>
							{m.rules_restore_defaults()}
						</Button>
					</form>
				{/if}

				<div class={headerActionPair}>
					<Button href="/rules?preview=1" variant="secondary" class={headerAction}>
						{m.rules_preview()}
					</Button>
					<Button
						type="button"
						variant="secondary"
						class={headerAction}
						onclick={() => (applyConfirmOpen = true)}
					>
						{m.rules_apply()}
					</Button>
				</div>
			</div>

			<RuleSuggestions suggestions={data.suggestions} />

			{#if data.preview}
				<div class="{cardBase} p-5">
					<p class="text-sm text-zinc-500">
						{m.rules_preview_heading_mobile()}
					</p>
					<p class="mt-2 text-2xl leading-tight font-bold text-zinc-950">
						{m.rules_preview_count({ count: data.preview.count })}
					</p>
					{#if data.preview.examples.length > 0}
						<div class="mt-4 divide-y divide-zinc-100">
							{#each data.preview.examples as item (item.transactionId)}
								<div class="py-3 first:pt-0 last:pb-0">
									<p class="font-mono text-xs text-zinc-700">{item.labelPreview}</p>
									<p class="mt-1 text-sm">
										<span class="text-zinc-400 italic">
											{categoryDisplayName(item.currentCategory)}
										</span>
										<span class="text-zinc-400"> → </span>
										<span class="font-semibold text-zinc-950">
											{categoryDisplayName(item.targetCategory)}
										</span>
									</p>
								</div>
							{/each}
						</div>
						{#if data.preview.count > data.preview.examples.length}
							<p class="mt-1 text-xs text-zinc-400">
								{m.rules_preview_more({ count: data.preview.count - data.preview.examples.length })}
							</p>
						{/if}
					{/if}
					<Button
						variant="secondary"
						type="button"
						class="mt-4 h-11 w-full !rounded-xl"
						onclick={() => (applyConfirmOpen = true)}
					>
						{m.rules_apply_confirm_label()}
					</Button>
				</div>
			{/if}

			<div>
				<label for="search-rules-mobile" class="sr-only">{m.rules_search_label()}</label>
				<SearchBar
					id="search-rules-mobile"
					placeholder={m.rules_search_placeholder()}
					bind:value={searchRules}
					clearLabel={m.common_search_clear_aria()}
					wrapperClass="w-full"
					inputClass="!bg-zinc-50 placeholder:text-zinc-400"
				/>
				<label class="mt-3 flex items-center gap-2 text-sm font-medium text-zinc-700">
					<Switch
						checked={showDefaults}
						ariaLabel={m.rules_toggle_show_defaults()}
						onchange={(v) => (showDefaults = v)}
					/>
					{m.rules_toggle_show_defaults()}
				</label>
			</div>

			{#if data.rules.length === 0}
				{#snippet emptyIcon()}
					<svg
						class="h-5 w-5 text-zinc-400"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="1.6"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="M4 6h16M8 12h8M11 18h2" />
					</svg>
				{/snippet}
				<EmptyState
					icon={emptyIcon}
					description={m.rules_empty()}
					ctaLabel={m.rules_create_first()}
					ctaVariant="secondary"
					onCtaClick={openCreateRuleModal}
				/>
			{:else if filteredRules.length === 0 && !showDefaults && searchRules.trim() === ''}
				<div class="flex flex-col items-start gap-2 py-6">
					<p class="text-sm text-zinc-600">{m.rules_defaults_hidden()}</p>
					<Button type="button" variant="secondary" size="sm" onclick={() => (showDefaults = true)}>
						{m.rules_toggle_show_defaults()}
					</Button>
				</div>
			{:else if filteredRules.length === 0}
				<div class="flex flex-col items-center gap-2 py-6 text-center">
					<p class="text-sm text-zinc-500">{m.rules_no_match()}</p>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						class="underline underline-offset-2"
						onclick={() => (searchRules = '')}
					>
						{m.rules_clear_search()}
					</Button>
				</div>
			{:else}
				<div class="space-y-3">
					{#each filteredRules as rule (rule.id)}
						{@const summary = conditionsSummary(rule)}
						{@const paused = pausedCopy(rule)}
						<div class={effectiveEnabled(rule) ? '' : 'opacity-60'}>
							<ListCard
								menuLabel={m.common_actions_for({ name: rule.name })}
								menuItems={[
									{ label: m.common_edit(), onSelect: () => openEditRuleModal(rule) },
									{
										label: m.common_delete(),
										danger: true,
										onSelect: () => (deleteRuleId = rule.id)
									}
								]}
							>
								<div class="flex items-start justify-between gap-3">
									<p class="min-w-0 font-bold text-zinc-950">
										{rule.name}
										{#if rule.defaultRuleKey !== null}
											<Badge tone="neutral" shape="rounded">{m.rules_badge_default()}</Badge>
										{/if}
									</p>
									<div class="-my-2.5 flex shrink-0 items-center gap-2">
										<form
											method="POST"
											action="?/toggle"
											bind:this={mobileToggleForms[rule.id]}
											use:enhance={handleToggleSubmit(rule)}
										>
											<input type="hidden" name="id" value={rule.id} />
											<input
												type="hidden"
												name="enabled"
												value={effectiveEnabled(rule) ? 'false' : 'true'}
											/>
											<Switch
												checked={effectiveEnabled(rule)}
												ariaLabel={effectiveEnabled(rule)
													? m.rules_status_active()
													: m.rules_status_inactive()}
												onchange={() => mobileToggleForms[rule.id]?.requestSubmit()}
											/>
										</form>
									</div>
								</div>
								<p class="mt-1 font-mono text-xs text-zinc-400 italic">
									{rule.matchText}
									{#if rule.isRegex}
										<Badge tone="neutral" shape="rounded">{m.rules_badge_regex()}</Badge>
									{/if}
								</p>
								<p class="mt-1 text-sm text-zinc-500">
									{categoryDisplayName(rule.targetCategory)} · {formatNatureLabel(
										rule.targetNature
									)}
								</p>
								{#if rule.tagIds.length > 0}
									<div class="mt-1.5"><TagChips tags={ruleTagChips(rule)} size="sm" /></div>
								{/if}
								{#if summary}
									<p class="mt-1 text-sm text-zinc-500">{summary}</p>
								{/if}
								<!-- #161, always visible rather than behind the card's `details` disclosure. The
								     reason a rule is not firing is the first thing the user needs, not a detail:
								     hiding it would leave the card looking exactly like a working rule, which is
								     the silent failure the pause exists to replace. -->
								{#if paused}
									<p class="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
										<Badge tone="neutral" shape="rounded">{m.rules_status_paused()}</Badge>
										{paused.reason}
									</p>
									<p class="mt-0.5 text-xs text-zinc-400">{paused.hint}</p>
								{/if}
							</ListCard>
						</div>
					{/each}
				</div>
			{/if}
		</div>

		<!-- Modal: create/edit rule -->
		<Modal
			open={createRuleOpen || editingRule !== null}
			title={editingRule ? m.rules_modal_edit_title() : m.rules_modal_create_title()}
			description={editingRule ? undefined : m.rules_modal_create_description()}
			variant="compact"
			onClose={closeRuleModal}
		>
			<!-- Visible mobile title: Modal's default header goes sr-only below lg
			     (see variant="compact"). aria-hidden since the dialog's accessible name is
			     already carried by the sr-only header. -->
			<p class="mb-4 font-heading text-lg font-bold text-zinc-950 lg:hidden" aria-hidden="true">
				{editingRule ? m.rules_modal_edit_title() : m.rules_modal_create_title()}
			</p>
			<form
				method="POST"
				action={editingRule ? '?/update' : '?/create'}
				class="space-y-4"
				use:enhance={() => {
					ruleFormSubmitting = true;
					return async ({ result, update }) => {
						await update();
						ruleFormSubmitting = false;
						if (result.type === 'success') closeRuleModal();
					};
				}}
			>
				{#if editingRule}
					<input type="hidden" name="id" value={editingRule.id} />
				{/if}
				<label class="grid gap-1 text-sm font-medium text-zinc-700">
					{m.rules_field_name()}
					<input
						name="name"
						value={editingRule?.name ?? ''}
						maxlength="80"
						required
						placeholder={m.rules_field_name_placeholder()}
						class={inputBase}
					/>
				</label>
				<label class="grid gap-1 text-sm font-medium text-zinc-700">
					{m.rules_field_match()}
					<div class="flex items-center gap-2">
						<IconButton
							pressed={ruleIsRegex}
							label={m.rules_regex_toggle_aria()}
							title={m.rules_regex_toggle_aria()}
							onclick={() => (ruleIsRegex = !ruleIsRegex)}
						>
							r
						</IconButton>
						<input
							name="matchText"
							value={editingRule?.matchText ?? ''}
							maxlength="80"
							required
							placeholder={ruleIsRegex
								? m.rules_field_match_placeholder_regex()
								: m.rules_field_match_placeholder()}
							class="{inputBase} flex-1 font-mono"
						/>
					</div>
					{#if ruleIsRegex}
						<p class="text-xs font-normal text-zinc-500">{m.rules_regex_note_lookbehind()}</p>
					{/if}
				</label>
				<input type="hidden" name="isRegex" value={ruleIsRegex ? 'true' : 'false'} />
				<label class="grid gap-1 text-sm font-medium text-zinc-700">
					{m.rules_field_target_category()}
					<input type="hidden" name="targetCategory" value={targetCategoryValue} />
					<Combobox
						value={targetCategoryValue}
						options={targetCategoryOptions}
						ariaLabel={m.rules_field_target_category()}
						placeholder={m.transactions_rule_target_category_placeholder()}
						onValueChange={(v) => {
							targetCategoryValue = v;
						}}
					/>
				</label>
				<label class="grid gap-1 text-sm font-medium text-zinc-700">
					{m.rules_field_target_nature()}
					<Select
						name="targetNature"
						value={editingRule?.targetNature ?? ''}
						ariaLabel={m.rules_field_target_nature()}
						options={[
							{ value: '', label: '—' },
							...data.natureOptions.map((n) => ({ value: n, label: formatNatureLabel(n) }))
						]}
					/>
				</label>
				<div class="grid gap-1 text-sm font-medium text-zinc-700">
					<span aria-hidden="true">{m.transactions_table_tags()}</span>
					<TagPicker
						options={tagOptions}
						bind:selected={ruleTagNames}
						name="tags"
						ariaLabel={m.transactions_table_tags()}
					/>
				</div>
				<!-- Closed by default: most rules need the label alone. A native <details> keeps its
				     fields mounted while closed, so an edit posts the stored conditions back unchanged
				     instead of clearing them (#1457). -->
				<details class="group/conditions" bind:open={conditionsOpen}>
					<summary
						class="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-medium text-zinc-700 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
					>
						<svg
							class="size-4 text-zinc-500 transition-transform group-open/conditions:rotate-90"
							viewBox="0 0 20 20"
							fill="currentColor"
							aria-hidden="true"
						>
							<path
								fill-rule="evenodd"
								d="M7.2 14.8a.75.75 0 0 1 0-1.06L10.94 10 7.2 6.26a.75.75 0 1 1 1.06-1.06l4.27 4.27a.75.75 0 0 1 0 1.06l-4.27 4.27a.75.75 0 0 1-1.06 0Z"
								clip-rule="evenodd"
							/>
						</svg>
						{m.rules_more_conditions()}
					</summary>
					<div class="mt-2 space-y-4">
						<label class="grid gap-1 text-sm font-medium text-zinc-700">
							{m.rules_field_account()}
							<Select
								name="accountId"
								value={editingRule?.accountId ?? ANY}
								ariaLabel={m.rules_field_account()}
								options={[
									{ value: ANY, label: m.rules_field_account_any() },
									...data.accounts.map((account) => ({ value: account.id, label: account.name }))
								]}
							/>
						</label>
						<label class="grid gap-1 text-sm font-medium text-zinc-700">
							{m.rules_field_direction()}
							<Select
								name="direction"
								value={editingRule?.direction ?? ANY}
								ariaLabel={m.rules_field_direction()}
								options={[
									{ value: ANY, label: m.rules_direction_any() },
									{ value: 'debit', label: m.import_designate_amount_sign_out() },
									{ value: 'credit', label: m.import_designate_amount_sign_in() }
								]}
							/>
						</label>
						<div class="grid grid-cols-2 gap-3">
							<label class="grid gap-1 text-sm font-medium text-zinc-700">
								{m.rules_field_amount_min()}
								<input
									name="amountMin"
									inputmode="decimal"
									autocomplete="off"
									value={amountInput(editingRule, editingRule?.amountMinMinor ?? null)}
									class="{inputBase} w-full min-w-0 tabular-nums"
								/>
							</label>
							<label class="grid gap-1 text-sm font-medium text-zinc-700">
								{m.rules_field_amount_max()}
								<input
									name="amountMax"
									inputmode="decimal"
									autocomplete="off"
									value={amountInput(editingRule, editingRule?.amountMaxMinor ?? null)}
									class="{inputBase} w-full min-w-0 tabular-nums"
								/>
							</label>
						</div>
					</div>
				</details>
				<!-- In the dialog, not behind it: the page banner sits under the backdrop while the
				     dialog stays open on a refusal. -->
				{#if form?.error}
					<AlertBanner variant="error">{form.error}</AlertBanner>
				{/if}
				<!-- Sticky: with the conditions open the dialog scrolls, and the save stays in reach. The
				     negative inset covers the dialog padding, or fields show through below the buttons. -->
				<div
					class="sticky -bottom-6 -mb-6 flex justify-end gap-3 border-t border-zinc-100 bg-white pt-4 pb-6 lg:-bottom-5 lg:-mb-5 lg:pb-5"
				>
					<TapLink onclick={closeRuleModal} disabled={ruleFormSubmitting}>
						{m.common_cancel()}
					</TapLink>
					<Button type="submit" loading={ruleFormSubmitting}>
						{editingRule ? m.common_save() : m.rules_create_submit()}
					</Button>
				</div>
			</form>
		</Modal>

		<!-- Confirm applying the rules -->
		<form
			method="POST"
			action="?/apply"
			use:enhance={() => {
				applySubmitting = true;
				return async ({ result, update }) => {
					await update();
					applySubmitting = false;
					if (result.type === 'success') applyConfirmOpen = false;
				};
			}}
		>
			<ConfirmDialog
				open={applyConfirmOpen}
				title={m.rules_apply_confirm_title()}
				confirmLabel={m.rules_apply_confirm_label()}
				confirmLoading={applySubmitting}
				onClose={() => (applyConfirmOpen = false)}
			>
				<p class="text-sm text-zinc-600">
					{#if data.preview}
						{m.rules_apply_confirm_count({ count: data.preview.count })}
					{:else}
						{m.rules_apply_confirm_all()}
					{/if}
				</p>
			</ConfirmDialog>
		</form>

		<!-- Confirm rule deletion -->
		<form
			method="POST"
			action="?/delete"
			use:enhance={() => {
				deleteSubmitting = true;
				return async ({ result, update }) => {
					await update();
					deleteSubmitting = false;
					if (result.type === 'success') deleteRuleId = null;
				};
			}}
		>
			<input type="hidden" name="id" value={deleteRuleId ?? ''} />
			<ConfirmDialog
				open={deleteRuleId !== null}
				title={m.rules_delete_confirm_title()}
				confirmLabel={m.common_delete()}
				tone="danger"
				confirmLoading={deleteSubmitting}
				onClose={() => (deleteRuleId = null)}
			>
				<p class="text-sm text-zinc-600">{m.rules_delete_confirm_body()}</p>
			</ConfirmDialog>
		</form>
	</section>
</main>
