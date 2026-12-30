<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import AlertDetails from '$lib/components/AlertDetails.svelte';
	import AlertDevices from '$lib/components/AlertDevices.svelte';
	import AlertMailCard from '$lib/components/AlertMailCard.svelte';
	import AlertPushCard from '$lib/components/AlertPushCard.svelte';
	import PageTrail from '$lib/components/ui/PageTrail.svelte';
	import MoneyInput from '$lib/components/ui/MoneyInput.svelte';
	import SwitchSetting from '$lib/components/ui/SwitchSetting.svelte';
	import { enhance } from '$lib/forms/enhance';
	import * as m from '$lib/paraglide/messages';
	import { cardBase, pageShell, pageTitle, sectionTitle } from '$lib/styles';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// What the member sees is what the next save posts, so it is held here and not re-read after one.
	let choice = $state(
		untrack(() => ({
			consentExpiry: data.consentExpiry,
			weeklyDigest: data.weeklyDigest,
			budgetLimit: data.budgetLimit
		}))
	);
	let largeCharge = $state(untrack(() => ({ ...data.largeCharge })));
	let lowBalance = $state(untrack(() => ({ ...data.lowBalance })));
	/** The currency the amounts on screen are in, posted with them. */
	let unit = $state(untrack(() => data.currency));

	/** The way out being set up, whose button then leads the card. */
	let settingUp = $state({ mail: false, push: false });

	let element = $state<HTMLFormElement>();
	let saved = $state(false);
	let errors = $state.raw<{ largeCharge?: string; lowBalance?: string }>({});
	// One save at a time: two answered out of order would store the older choice.
	let saving = false;
	let changedMeanwhile = false;

	/** Saved on each change: there is no button to forget. */
	async function save(): Promise<void> {
		if (saving) {
			changedMeanwhile = true;
			return;
		}
		saving = true;
		saved = false;
		await tick();
		element?.requestSubmit();
	}

	function afterSave(succeeded: boolean): void {
		saving = false;
		saved = succeeded;
		// With no amount left, the unit is the base again: an amount in the old one says nothing.
		if (data.currency !== unit) {
			unit = data.currency;
			largeCharge.amount = data.largeCharge.amount;
			lowBalance.amount = data.lowBalance.amount;
		}
		if (changedMeanwhile) {
			changedMeanwhile = false;
			void save();
		}
	}

	/** Switched on with no amount to propose, the alert waits for one instead of being refused. */
	async function toggleAmount(name: 'largeCharge' | 'lowBalance', on: boolean): Promise<void> {
		const threshold = name === 'largeCharge' ? largeCharge : lowBalance;
		threshold.on = on;
		if (!on || threshold.amount !== '') return save();
		await tick();
		element?.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.focus();
	}

	/** No `change` fires on a field left as empty as it was, and its alert would only look on. */
	function leftEmpty(amount: string): void {
		if (amount === '') void save();
	}
</script>

<svelte:head>
	<title>{m.alert_settings_page_title()}</title>
</svelte:head>

<main class={pageShell}>
	<section class="mx-auto max-w-3xl space-y-4">
		<PageTrail of="/settings/alerts" />
		<div class="flex items-baseline justify-between gap-4">
			<h1 class={pageTitle}>{m.nav_alerts()}</h1>
			<p role="status" class="text-sm text-zinc-500">
				{saved ? m.alert_settings_saved() : ''}
			</p>
		</div>

		<form
			method="POST"
			action="?/save"
			class="{cardBase} divide-y divide-zinc-100 px-5 py-1"
			bind:this={element}
			use:enhance={() =>
				async ({ result, update }) => {
					// `update` would move the focus to the top of the page, under whoever is typing.
					if (result.type === 'success') {
						errors = {};
						await invalidateAll();
					} else if (result.type === 'failure') errors = result.data?.errors ?? {};
					else await update();
					afterSave(result.type === 'success');
				}}
		>
			<input type="hidden" name="currency" value={unit} />
			{#each Object.entries(choice) as [name, on] (name)}
				{#if on}<input type="hidden" {name} value="on" />{/if}
			{/each}

			{#if data.bankSync}
				<SwitchSetting
					id="alert-consent"
					label={m.alert_settings_consent()}
					info={m.alert_settings_consent_info()}
					checked={choice.consentExpiry}
					onchange={(on) => {
						choice.consentExpiry = on;
						void save();
					}}
				/>
			{/if}
			<SwitchSetting
				id="alert-digest"
				label={m.alert_settings_digest()}
				info={m.alert_settings_digest_info()}
				checked={choice.weeklyDigest}
				onchange={(on) => {
					choice.weeklyDigest = on;
					void save();
				}}
			/>
			<SwitchSetting
				id="alert-budget"
				label={m.alert_settings_budget()}
				info={m.alert_settings_budget_info()}
				checked={choice.budgetLimit}
				onchange={(on) => {
					choice.budgetLimit = on;
					void save();
				}}
			/>
			<div>
				<SwitchSetting
					id="alert-charge"
					label={m.alert_settings_charge()}
					info={m.alert_settings_charge_info()}
					checked={largeCharge.on}
					onchange={(on) => toggleAmount('largeCharge', on)}
				/>
				{#if largeCharge.on}
					<div
						class="max-w-xs pb-4"
						onchange={save}
						onfocusout={() => leftEmpty(largeCharge.amount)}
					>
						<MoneyInput
							name="largeCharge"
							label={m.alert_settings_charge_amount()}
							bind:value={largeCharge.amount}
							currency={unit}
							required={false}
							allowZero={false}
							error={errors.largeCharge}
						/>
					</div>
				{/if}
			</div>
			<div>
				<SwitchSetting
					id="alert-balance"
					label={m.alert_settings_balance()}
					info={m.alert_settings_balance_info()}
					checked={lowBalance.on}
					onchange={(on) => toggleAmount('lowBalance', on)}
				/>
				{#if lowBalance.on}
					<div
						class="max-w-xs pb-4"
						onchange={save}
						onfocusout={() => leftEmpty(lowBalance.amount)}
					>
						<MoneyInput
							name="lowBalance"
							label={m.alert_settings_balance_amount()}
							bind:value={lowBalance.amount}
							currency={unit}
							required={false}
							allowNegative
							error={errors.lowBalance}
						/>
					</div>
				{/if}
			</div>
		</form>

		{#if data.sending.browser || data.sending.mail || data.sending.push}
			<div class="{cardBase} divide-y divide-zinc-100 px-5 py-1">
				<h2 class="{sectionTitle} flex min-h-14 items-center text-zinc-900">
					{m.alert_ways_title()}
				</h2>
				{#if data.sending.browser}
					<AlertDevices
						browser={data.sending.browser}
						isSecondary={settingUp.mail || settingUp.push}
					/>
				{/if}
				{#if data.sending.mail}
					<AlertMailCard
						mail={data.sending.mail}
						asksCode={data.asksCode}
						bind:isOpen={settingUp.mail}
					/>
				{/if}
				{#if data.sending.push}
					<AlertPushCard
						push={data.sending.push}
						asksCode={data.asksCode}
						bind:isOpen={settingUp.push}
					/>
				{/if}
				{#if data.sending.details !== null}<AlertDetails details={data.sending.details} />{/if}
			</div>
		{/if}
	</section>
</main>
