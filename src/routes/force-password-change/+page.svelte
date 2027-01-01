<script lang="ts">
	import AuthCard from '$lib/components/ui/AuthCard.svelte';
	import NewPasswordField from '$lib/components/ui/NewPasswordField.svelte';
	import PasswordInput from '$lib/components/ui/PasswordInput.svelte';
	import Button from '$lib/components/Button.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import { formatMoment } from '$lib/domain/dateFormat';
	import { getLocale } from '$lib/paraglide/runtime';
	import * as m from '$lib/paraglide/messages';
	import type { PageProps } from './$types';
	import Icon from '$lib/components/ui/Icon.svelte';

	let { data, form }: PageProps = $props();

	const resetLine = $derived.by(() => {
		if (!data.reset) return null;
		const at = formatMoment(data.reset.occurredAt, getLocale());
		return data.reset.kind === 'password_reset_on_server'
			? m.force_password_reset_on_server({ at })
			: m.force_password_reset_by_admin({ at });
	});
</script>

<svelte:head>
	<title>{m.force_password_page_title()}</title>
</svelte:head>

<AuthCard>
	{#snippet title()}
		<p
			class="mb-4 flex items-center gap-1.5 rounded-md border border-positive-line bg-positive-soft px-3 py-2 text-sm font-medium text-positive"
		>
			<Icon name="check-circle" class="h-4 w-4 shrink-0" />
			{m.force_password_verified_notice()}
		</p>
		<h1 class="text-xl font-bold">{m.force_password_heading()}</h1>
		<div class="mt-1 flex items-center text-sm text-zinc-600">
			<p>{resetLine ?? m.force_password_description()}</p>
			<InfoTip text={m.two_factor_against_reset()} />
		</div>
		{#if data.alertAddressErased}
			<p class="mt-2 text-sm text-zinc-600">{m.alert_address_erased_where_again()}</p>
		{/if}
	{/snippet}

	<form class="space-y-4" method="POST" autocomplete="off">
		<NewPasswordField
			name="newPassword"
			label={m.force_password_new_label()}
			labelClass="text-[11px] font-medium tracking-wide text-zinc-500 uppercase"
			minLength={data.passwordMinLength}
			email={data.email}
		/>

		<label class="block space-y-2 text-sm">
			<span class="block text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
				{m.force_password_confirm_label()}
			</span>
			<PasswordInput name="confirmPassword" required autocomplete="new-password" />
		</label>

		{#if form?.passwordError}
			<AlertBanner variant="error">{form.passwordError}</AlertBanner>
		{/if}

		<Button type="submit" class="w-full justify-center !rounded-xl">
			{m.force_password_submit()}
		</Button>
	</form>

	<form method="POST" action="/logout" class="mt-4">
		<TapLink type="submit">{m.force_password_logout()}</TapLink>
	</form>
</AuthCard>
