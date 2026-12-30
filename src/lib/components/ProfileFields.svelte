<script lang="ts">
	import DateField from '$lib/components/ui/DateField.svelte';
	import { PERSON_NAME_MAX } from '$lib/domain/personName';
	import { amountsHidden } from '$lib/money/amountsHidden.svelte';
	import * as m from '$lib/paraglide/messages';
	import { hiddenField, inputBase } from '$lib/styles';

	/** First name, last name and date of birth (#1905), in the settings and at sign-up. */
	let {
		profile,
		refused = null
	}: {
		/** `birthDate` is the ISO day; an empty text is a part not given. */
		profile: { firstName: string; lastName: string; birthDate: string };
		/** The part the server refused: said under its field, which takes the focus. */
		refused?: { name: 'firstName' | 'lastName' | 'birthDate'; why: string } | null;
	} = $props();

	const uid = $props.id();

	/**
	 * Dots until the field has the focus, as an amount (#1826). The mask leaves an empty field alone by
	 * its placeholder, hence the blank one of the two names.
	 */
	const field = $derived(`${inputBase} ${amountsHidden() ? hiddenField : ''}`);

	$effect(() => {
		if (refused) document.getElementById(`${uid}-${refused.name}`)?.focus();
	});
</script>

{#snippet refusal(name: 'firstName' | 'lastName' | 'birthDate')}
	{#if refused?.name === name}
		<p id="{uid}-refusal" role="alert" class="text-xs text-rose-700">{refused.why}</p>
	{/if}
{/snippet}

{#snippet nameField(
	name: 'firstName' | 'lastName',
	label: string,
	autocomplete: 'given-name' | 'family-name'
)}
	<div class="grid min-w-0 content-start gap-1.5">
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
			class="{field} w-full min-w-0 aria-invalid:border-rose-500 aria-invalid:focus:border-rose-500 aria-invalid:focus:ring-rose-500"
		/>
		{@render refusal(name)}
	</div>
{/snippet}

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
