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

	type Field = 'firstName' | 'lastName' | 'birthDate';

	const uid = $props.id();
	let saving = $state(false);
	/** No answer from the server: about the form, not about a field. */
	let error = $state('');
	let refused = $state<{ name: Field; why: string } | null>(null);

	/**
	 * Dots until the field has the focus, as an amount (#1826). The mask leaves an empty field alone by
	 * its placeholder, hence the blank one of the two names.
	 */
	const field = $derived(`${inputBase} ${amountsHidden() ? hiddenField : ''}`);

	function forget(): void {
		error = '';
		refused = null;
	}

	function close(): void {
		forget();
		onClose();
	}
</script>

{#snippet refusal(name: Field)}
	{#if refused?.name === name}
		<p id="{uid}-refusal" role="alert" class="text-xs text-rose-700">{refused.why}</p>
	{/if}
{/snippet}

{#snippet nameField(
	name: 'firstName' | 'lastName',
	label: string,
	autocomplete: 'given-name' | 'family-name'
)}
	<div class="grid content-start gap-1.5">
		<label for="{uid}-{name}" class="text-sm font-medium text-zinc-700">{label}</label>
		<input
			id="{uid}-{name}"
			type="text"
			{name}
			{autocomplete}
			maxlength={PERSON_NAME_MAX}
			placeholder=" "
			value={profile[name]}
			aria-invalid={refused?.name === name ? 'true' : undefined}
			aria-describedby={refused?.name === name ? `${uid}-refusal` : undefined}
			class="{field} aria-invalid:border-rose-500 aria-invalid:focus:border-rose-500 aria-invalid:focus:ring-rose-500"
		/>
		{@render refusal(name)}
	</div>
{/snippet}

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
		oninput={forget}
		use:enhance={() => {
			saving = true;
			forget();
			return async ({ result, update }) => {
				saving = false;
				// No answer: what was typed stays, to be sent again.
				if (result.type === 'error') return void (error = m.error_generic_description());
				await update({ reset: false });
				if (result.type === 'success') close();
				else if (result.type === 'failure') {
					const name = result.data?.profileField as Field;
					refused = { name, why: String(result.data?.profileError) };
					// Back to the field to correct: the button that had the focus was disabled meanwhile.
					document.getElementById(`${uid}-${name}`)?.focus();
				}
			};
		}}
	>
		<div class="grid gap-4 sm:grid-cols-2">
			{@render nameField('firstName', m.profile_first_name(), 'given-name')}
			{@render nameField('lastName', m.profile_last_name(), 'family-name')}
		</div>
		<div class="grid gap-1.5">
			<label for="{uid}-birthDate" class="text-sm font-medium text-zinc-700">
				{m.profile_birth_date()}
			</label>
			<DateField
				id="{uid}-birthDate"
				name="birthDate"
				autocomplete="bday"
				value={profile.birthDate}
				class={field}
			/>
			{@render refusal('birthDate')}
		</div>
		{#if error}
			<AlertBanner variant="error" focusOnShow>{error}</AlertBanner>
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
