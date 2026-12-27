<script lang="ts">
	import { enhance } from '$lib/forms/enhance';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import DateField from '$lib/components/ui/DateField.svelte';
	import BackLink from '$lib/components/ui/BackLink.svelte';
	import { createFlash } from '$lib/flash.svelte';
	import { resolve } from '$app/paths';
	import { cardBase, inputBase, pageShell, pageTitle } from '$lib/styles';
	import { formatShortDate } from '$lib/domain/dateFormat';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const card = `${cardBase} p-5`;
	const eyebrow = 'font-sans text-[11px] font-semibold tracking-wide text-zinc-500 uppercase';
	const day = (iso: string) => formatShortDate(iso, getLocale());
	// The first currency with no rate is the one the member most likely came to type.
	// Writable: the Select overrides it; set during SSR too, so the unit beside the rate is there.
	let currency = $derived(
		(data.currencies.find((c) => !c.found) ?? data.currencies[0])?.currency ?? ''
	);
	let saving = $state(false);
	const saved = createFlash();
	// A form posted before the page was ready reloads it: only then does the banner answer.
	let answeredByButton = $state(false);
	$effect(() => {
		// Another currency is another rate, not the one just saved.
		void currency;
		saved.clear();
	});
	// A rate dated today reaches no past row: the date starts at the oldest row still waiting.
	const waitingSince = $derived(
		data.currencies.find((c) => c.currency === currency)?.waitingSince ?? null
	);

	const missingLine = {
		stale: m.rates_missing_stale,
		not_published: m.rates_missing_not_published,
		not_fetched: m.rates_missing_fetching
	};
	// A typed rate in force is shown, with its Remove, in the rates in force; the list below holds
	// the others, so no rate is told twice.
	const inForce = $derived(
		new Set(
			data.currencies.flatMap(({ currency: code, found }) =>
				found?.source === 'member' ? [`${code}|${found.date}`] : []
			)
		)
	);
	const typedInForce = (code: string, date: string) =>
		data.typed.find((rate) => rate.currency === code && rate.date === date);
	const others = $derived(
		data.typed.filter((rate) => !inForce.has(`${rate.currency}|${rate.date}`))
	);
</script>

<svelte:head>
	<title>{m.rates_page_title()}</title>
</svelte:head>

{#snippet removeButton(rate: { id: string; currency: string; date: string })}
	<form method="POST" action="?/removeRate" use:enhance>
		<input type="hidden" name="id" value={rate.id} />
		<Button
			type="submit"
			variant="ghost-danger"
			size="sm"
			aria-label={m.rates_remove_label({ currency: rate.currency, date: day(rate.date) })}
		>
			{m.rates_remove()}
		</Button>
	</form>
{/snippet}

<main class={pageShell}>
	<section class="mx-auto max-w-3xl space-y-4">
		<BackLink href={resolve('/settings')} label={m.rates_back()} />
		<h1 class={pageTitle}>{m.rates_heading()}</h1>

		{#if form?.removeError}
			<AlertBanner variant="error">{form.removeError}</AlertBanner>
		{:else if form?.rateSaved && !answeredByButton}
			<AlertBanner variant="success">{m.rates_saved()}</AlertBanner>
		{:else if form?.rateRemoved}
			<AlertBanner variant="success">{m.rates_removed()}</AlertBanner>
		{/if}

		{#if data.currencies.length === 0}
			<div class={card}><p class="text-sm text-zinc-600">{m.rates_none_in_use()}</p></div>
		{:else}
			<div class={card}>
				<h2 class={eyebrow}>{m.rates_current_heading()}</h2>
				<ul class="mt-3 divide-y divide-zinc-100">
					{#each data.currencies as { currency: code, found, missing } (code)}
						<li class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
							<span class="font-medium">{code}</span>
							{#if found}
								<span class="flex items-center gap-3">
									<span class="text-right">
										<span class="tabular-nums">1 EUR = {found.rate} {code}</span>
										<span class="block text-xs text-zinc-500">
											{found.source === 'member'
												? m.rates_source_member({ date: day(found.date) })
												: m.rates_source_ecb({ date: day(found.date) })}
										</span>
									</span>
									{#if found.source === 'member'}
										{@const typed = typedInForce(code, found.date)}
										{#if typed}{@render removeButton(typed)}{/if}
									{/if}
								</span>
							{:else}
								<span class="text-sm text-amber-800">
									{data.fetching && missing ? missingLine[missing]() : m.rates_missing_off()}
								</span>
							{/if}
						</li>
					{/each}
				</ul>
			</div>

			<form
				method="POST"
				action="?/setRate"
				class={card}
				oninput={saved.clear}
				use:enhance={({ formData, formElement }) => {
					saving = true;
					const sent = JSON.stringify([...formData]);
					saved.clear();
					return async ({ result, update }) => {
						const untouched = JSON.stringify([...new FormData(formElement)]) === sent;
						answeredByButton = result.type === 'success' && untouched;
						await update({ reset: false });
						saving = false;
						if (answeredByButton) saved.show();
					};
				}}
			>
				<h2 class={eyebrow}>{m.rates_form_heading()}</h2>
				<p class="mt-1 text-xs text-zinc-500">
					{data.fetching ? m.rates_form_hint() : m.rates_form_hint_off()}
				</p>
				<div class="mt-3 grid gap-3 sm:grid-cols-[8rem_1fr_1fr_auto] sm:items-start">
					<div>
						<p class="mb-1.5 text-sm font-medium text-zinc-600">{m.rates_currency_label()}</p>
						<Select
							name="currency"
							bind:value={currency}
							ariaLabel={m.rates_currency_label()}
							options={data.currencies.map((c) => ({ value: c.currency, label: c.currency }))}
						/>
					</div>
					<div>
						<label for="rate-date" class="mb-1.5 block text-sm font-medium text-zinc-600">
							{m.rates_date_label()}
						</label>
						{#key waitingSince}
							<DateField
								id="rate-date"
								name="date"
								value={waitingSince ?? data.today}
								max={data.today}
								required
							/>
						{/key}
						{#if waitingSince}
							<p class="mt-1 text-xs text-zinc-500">
								{m.rates_date_hint({ date: day(waitingSince) })}
							</p>
						{/if}
					</div>
					<div>
						<label for="rate-value" class="mb-1.5 block text-sm font-medium text-zinc-600">
							{m.rates_rate_label()}
						</label>
						<span class="flex items-center gap-2">
							<input
								id="rate-value"
								name="rate"
								class="{inputBase} w-full min-w-0"
								inputmode="decimal"
								autocomplete="off"
								required
								placeholder={getLocale() === 'fr' ? '0,8534' : '0.8534'}
								aria-invalid={form?.refused ? 'true' : undefined}
								aria-describedby={form?.rateError ? 'rate-error' : undefined}
							/>
							<span class="text-sm text-zinc-600">{currency}</span>
						</span>
					</div>
					<!-- Top-aligned so the date's hint hangs below its row; this offset is the labels' height. -->
					<div class="sm:pt-[26px]">
						<Button
							type="submit"
							size="field"
							loading={saving}
							done={saved.on}
							doneLabel={m.common_saved()}
						>
							{m.common_save()}
						</Button>
					</div>
				</div>
				{#if form?.rateError}
					<div id="rate-error" class="mt-3">
						<AlertBanner variant="error">{form.rateError}</AlertBanner>
					</div>
				{/if}
			</form>
		{/if}

		{#if others.length > 0}
			<div class={card}>
				<h2 class={eyebrow}>{m.rates_typed_heading()}</h2>
				<ul class="mt-3 divide-y divide-zinc-100">
					{#each others as rate (rate.id)}
						<li class="flex items-center justify-between gap-4 py-2">
							<span class="tabular-nums">
								<span class="font-medium">{rate.currency}</span>
								<span class="text-zinc-500">· {day(rate.date)} ·</span>
								1 EUR = {rate.rate}
							</span>
							{@render removeButton(rate)}
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	</section>
</main>
