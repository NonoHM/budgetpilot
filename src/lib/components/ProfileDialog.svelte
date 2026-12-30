<script lang="ts">
	import Modal from '$lib/components/Modal.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import DateField from '$lib/components/ui/DateField.svelte';
	import DialogPhoneHeader from '$lib/components/ui/DialogPhoneHeader.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { PERSON_NAME_MAX } from '$lib/domain/personName';
	import { enhance } from '$lib/forms/enhance';
	import { amountsHidden } from '$lib/money/amountsHidden.svelte';
	import * as m from '$lib/paraglide/messages';
	import { hiddenField, inputBase } from '$lib/styles';

	/** Where a member types their name and date of birth (#1905), all optional. */
	let {
		open,
		profile,
		onClose
	}: {
		open: boolean;
		/** `birthDate` is the ISO day; an empty text is a part not given. */
		profile: { firstName: string; lastName: string; birthDate: string };
		onClose: () => void;
	} = $props();

	let saving = $state(false);
	let error = $state('');

	/**
	 * Dots until the field has the focus, as an amount (#1826). The mask leaves an empty field alone by
	 * its placeholder, hence the blank one of the two names.
	 */
	const field = $derived(`${inputBase} ${amountsHidden() ? hiddenField : ''}`);

	function close(): void {
		error = '';
		onClose();
	}
</script>

<Modal
	{open}
	title={m.profile_title()}
	description={m.profile_description()}
	variant="compact"
	busy={saving}
	startInField={!amountsHidden()}
	onClose={close}
>
	<DialogPhoneHeader title={m.profile_title()} description={m.profile_description()} icon="user" />
	<form
		method="POST"
		action="?view=account&/saveProfile"
		class="mt-5 space-y-4 lg:mt-0"
		use:enhance={() => {
			saving = true;
			error = '';
			return async ({ result, update }) => {
				saving = false;
				// No answer: what was typed stays, to be sent again.
				if (result.type === 'error') return void (error = m.error_generic_description());
				await update({ reset: false });
				if (result.type === 'success') close();
				else if (result.type === 'failure') error = String(result.data?.profileError ?? '');
			};
		}}
	>
		<div class="grid gap-4 sm:grid-cols-2">
			<label class="grid gap-1.5 text-sm font-medium text-zinc-700">
				{m.profile_first_name()}
				<input
					type="text"
					name="firstName"
					autocomplete="given-name"
					maxlength={PERSON_NAME_MAX}
					value={profile.firstName}
					placeholder=" "
					class={field}
				/>
			</label>
			<label class="grid gap-1.5 text-sm font-medium text-zinc-700">
				{m.profile_last_name()}
				<input
					type="text"
					name="lastName"
					autocomplete="family-name"
					maxlength={PERSON_NAME_MAX}
					value={profile.lastName}
					placeholder=" "
					class={field}
				/>
			</label>
		</div>
		<div class="grid gap-1.5">
			<label for="birth-date" class="text-sm font-medium text-zinc-700">
				{m.profile_birth_date()}
			</label>
			<DateField
				id="birth-date"
				name="birthDate"
				autocomplete="bday"
				value={profile.birthDate}
				class={field}
			/>
		</div>
		{#if error}
			<AlertBanner variant="error">{error}</AlertBanner>
		{/if}
		<div class="flex gap-2 lg:justify-end lg:gap-3">
			<TapLink class="flex-1 justify-center lg:flex-none" onclick={close} disabled={saving}>
				{m.common_cancel()}
			</TapLink>
			<Button type="submit" loading={saving} class="h-11 flex-1 lg:h-auto lg:flex-none">
				{m.common_save()}
			</Button>
		</div>
	</form>
</Modal>
