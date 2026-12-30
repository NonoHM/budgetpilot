<script lang="ts">
	import Modal from '$lib/components/Modal.svelte';
	import AlertBanner from '$lib/components/AlertBanner.svelte';
	import Button from '$lib/components/Button.svelte';
	import DialogPhoneHeader from '$lib/components/ui/DialogPhoneHeader.svelte';
	import ProfileFields from './ProfileFields.svelte';
	import TapLink from '$lib/components/ui/TapLink.svelte';
	import { enhance } from '$lib/forms/enhance';
	import { amountsHidden } from '$lib/money/amountsHidden.svelte';
	import * as m from '$lib/paraglide/messages';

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

	let saving = $state(false);
	/** No answer from the server: about the form, not about a field. */
	let error = $state('');
	let refused = $state<{ name: Field; why: string } | null>(null);

	function forget(): void {
		error = '';
		refused = null;
	}

	function close(): void {
		forget();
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
					refused = {
						name: result.data?.profileField as Field,
						why: String(result.data?.profileError)
					};
				}
			};
		}}
	>
		<ProfileFields {profile} {refused} />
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
