<script lang="ts">
	import DateField from '$lib/components/ui/DateField.svelte';
	import { parsePersonName, PERSON_NAME_MAX } from '$lib/domain/personName';
	import { amountsHidden } from '$lib/money/amountsHidden.svelte';
	import * as m from '$lib/paraglide/messages';
	import { hiddenField, inputBase } from '$lib/styles';

	/** First name, last name and date of birth (#1905), in the settings and at sign-up. */
	type Refusal = { name: 'firstName' | 'lastName' | 'birthDate'; why: string } | null;

	let {
		profile,
		refused = null,
		only
	}: {
		/** `birthDate` is the ISO day; an empty text is a part not given. */
		profile: { firstName: string; lastName: string; birthDate: string };
		/** The part the server refused: said under its field, which takes the focus. */
		refused?: Refusal;
		/** One half alone: sign-up opens on the names and ends on the date. */
		only?: 'names' | 'birthDate';
	} = $props();

	const uid = $props.id();

	/**
	 * Dots until the field has the focus, as an amount (#1826). The mask leaves an empty field alone by
	 * its placeholder, hence the blank one of the two names.
	 */
	const field = $derived(`${inputBase} ${amountsHidden() ? hiddenField : ''}`);

	const nameRule = m.profile_error_name({ max: PERSON_NAME_MAX });
	/** Said before anything is sent: a round trip would empty the password of a sign-up. */
	let found = $state<Refusal>(null);
	/** The answer of the server that a correction has made out of date. */
	let corrected = $state.raw<Refusal>(null);
	const shown = $derived(found ?? (refused === corrected ? null : refused));

	function forget(): void {
		found = null;
		corrected = refused;
	}

	function goTo(box: HTMLElement | null): void {
		box?.focus();
		// The tab bar of a phone covers the foot of the screen, where the reason would be.
		box?.scrollIntoView({ block: 'center' });
	}

	$effect(() => {
		if (refused) goTo(document.getElementById(`${uid}-${refused.name}`));
	});

	/** The reason is said under the field: the browser's own bubble would say it twice, over the next one. */
	function refuse(event: Event & { currentTarget: HTMLElement }): void {
		event.preventDefault();
		const box = event.target as HTMLInputElement;
		if (event.currentTarget.querySelector(':invalid') !== box) return;
		if (box.name === 'firstName' || box.name === 'lastName')
			found = { name: box.name, why: nameRule };
		goTo(box);
	}
</script>

{#snippet refusal(name: 'firstName' | 'lastName' | 'birthDate')}
	{#if shown?.name === name}
		<p id="{uid}-refusal" role="alert" class="text-xs text-rose-700">{shown.why}</p>
	{/if}
{/snippet}

{#snippet nameField(
	name: 'firstName' | 'lastName',
	label: string,
	autocomplete: 'given-name' | 'family-name'
)}
	<div class="grid min-w-0 content-start gap-1.5">
		<label for="{uid}-{name}" class="text-sm font-medium">{label}</label>
		<input
			id="{uid}-{name}"
			type="text"
			{name}
			{autocomplete}
			maxlength={PERSON_NAME_MAX}
			placeholder=" "
			value={profile[name]}
			aria-invalid={shown?.name === name ? 'true' : undefined}
			aria-describedby={shown?.name === name ? `${uid}-refusal` : undefined}
			oninput={({ currentTarget: box }) =>
				box.setCustomValidity(parsePersonName(box.value) === false ? nameRule : '')}
			class="{field} w-full min-w-0 aria-invalid:border-rose-500 aria-invalid:focus:border-rose-500 aria-invalid:focus:ring-rose-500"
		/>
		{@render refusal(name)}
	</div>
{/snippet}

<div class="grid gap-4" oninput={forget} oninvalidcapture={refuse}>
	{#if only !== 'birthDate'}
		<div class="grid gap-4 min-[380px]:grid-cols-2">
			{@render nameField('firstName', m.profile_first_name(), 'given-name')}
			{@render nameField('lastName', m.profile_last_name(), 'family-name')}
		</div>
	{/if}
	{#if only !== 'names'}
		<div class="grid gap-1.5">
			<label for="{uid}-birthDate" class="text-sm font-medium">{m.profile_birth_date()}</label>
			<DateField
				id="{uid}-birthDate"
				name="birthDate"
				autocomplete="bday"
				value={profile.birthDate}
				max={new Date().toISOString().slice(0, 10)}
				tooLate={m.profile_error_birth_date()}
				class={field}
			/>
			{@render refusal('birthDate')}
		</div>
	{/if}
</div>
