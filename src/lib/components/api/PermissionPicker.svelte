<script lang="ts">
	import CheckboxField from '$lib/components/ui/CheckboxField.svelte';
	import Collapsible from '$lib/components/ui/Collapsible.svelte';
	import InfoTip from '$lib/components/ui/InfoTip.svelte';
	import Select from '$lib/components/ui/Select.svelte';
	import {
		accessLevelOf,
		accessLevelsOf,
		API_SCOPES,
		API_SUBJECT_FAMILIES,
		canDelete,
		FORCE_DELETION,
		withAccessLevel,
		type AccessLevel,
		type ApiFamily,
		type ApiScope,
		type ApiSubject
	} from '$lib/domain/accessTokens';
	import * as m from '$lib/paraglide/messages';
	import {
		FAMILY_LABEL,
		levelLabel,
		permissionLines,
		SUBJECT_INFO,
		SUBJECT_LABEL
	} from './permissionText';

	/**
	 * What an access token may do (#1856): one line per subject, one choice per line, in families that
	 * fold and say what is chosen in them. The choices post as `scope`, folded or not.
	 */
	let {
		scopes = $bindable(),
		readOnly = false,
		onchange
	}: {
		scopes: ApiScope[];
		/** The instance takes no change through the API (#1738): only what can be read is offered. */
		readOnly?: boolean;
		/** A choice was made. The menus are no native fields, so the form hears no `input` of them. */
		onchange?: () => void;
	} = $props();

	/** One family open at a time, so the dialog keeps its height on a phone. */
	let openFamily = $state<ApiFamily | null>(null);

	const levels = $derived((subject: ApiSubject) =>
		accessLevelsOf(subject).filter((level) => !readOnly || level === 'none' || level === 'read')
	);
	const families = $derived(
		(Object.keys(API_SUBJECT_FAMILIES) as ApiFamily[]).map((family) => ({
			family,
			subjects: API_SUBJECT_FAMILIES[family].filter((subject) => levels(subject).length > 1),
			offered: API_SCOPES.filter((scope) =>
				API_SUBJECT_FAMILIES[family].some((subject) => scope.startsWith(`${subject}:`))
			)
		}))
	);
</script>

<!-- Named like its inputs, so a refusal of the choices brings the focus back here (`ReauthDialog`). -->
<fieldset
	name="scope"
	tabindex="-1"
	class="min-w-0 space-y-2 rounded-xl focus:ring-2 focus:ring-zinc-400 focus:ring-offset-4 focus:outline-none"
>
	<legend class="sr-only">{m.api_permissions_label()}</legend>
	{#each scopes as scope (scope)}<input type="hidden" name="scope" value={scope} />{/each}
	<div class="flex h-4 items-center">
		<span aria-hidden="true" class="text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
			{m.api_permissions_label()}
		</span>
		<span class="-ml-1.5 flex"><InfoTip text={m.api_permissions_info()} /></span>
	</div>
	<div class="divide-y divide-zinc-200 rounded-xl border border-zinc-200">
		{#each families as { family, subjects, offered } (family)}
			{@const lines = permissionLines(scopes, offered)}
			<div>
				<Collapsible
					label={FAMILY_LABEL[family]()}
					value={lines.length > 0 ? lines : [m.api_scope_none()]}
					open={openFamily === family}
					ontoggle={() => (openFamily = openFamily === family ? null : family)}
				>
					<div class="pr-1 pb-2 pl-3">
						{#each subjects as subject (subject)}
							{@const level = accessLevelOf(scopes, subject)}
							{@const label = SUBJECT_LABEL[subject]()}
							{@const info = SUBJECT_INFO[subject]?.()}
							<div class="flex min-h-11 items-center gap-2">
								<!-- The name gives way first, down to its longest word, then the choice wraps (320 px). -->
								<span
									class="min-w-min shrink-[999] text-sm {level === 'none'
										? 'text-zinc-600'
										: 'text-zinc-900'}"
								>
									{label}
								</span>
								{#if info}<span class="-mx-3 flex shrink-0"><InfoTip text={info} /></span>{/if}
								<Select
									quiet
									class="ml-auto min-w-0 {level === 'none'
										? 'text-zinc-500'
										: 'font-medium text-zinc-900'}"
									options={levels(subject).map((each) => ({
										value: each,
										label: levelLabel(subject, each)
									}))}
									value={level}
									onValueChange={(next) => {
										scopes = withAccessLevel(scopes, subject, next as AccessLevel);
										onchange?.();
									}}
									ariaLabel={label}
								/>
							</div>
						{/each}
					</div>
				</Collapsible>
			</div>
		{/each}
	</div>
	<!-- Means nothing without something to delete, so it shows and goes with it (#1804). -->
	{#if canDelete(scopes)}
		<div class="flex min-h-11 items-center">
			<CheckboxField
				name="force"
				label={m.api_force()}
				bind:checked={
					() => scopes.includes(FORCE_DELETION),
					(force) => {
						scopes = force
							? [...scopes, FORCE_DELETION]
							: scopes.filter((scope) => scope !== FORCE_DELETION);
						onchange?.();
					}
				}
			/>
			<InfoTip text={m.api_force_info()} />
		</div>
	{/if}
</fieldset>
