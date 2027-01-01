<script lang="ts">
	import { tick } from 'svelte';
	import { Combobox } from 'bits-ui';
	import * as m from '$lib/paraglide/messages';
	import { listOption } from '$lib/styles';
	import Icon from './Icon.svelte';

	type Option = { value: string; label: string };

	let {
		options,
		id,
		value = $bindable(),
		name,
		placeholder = m.common_select_placeholder(),
		ariaLabel,
		disabled = false,
		softDisabled = false,
		'aria-describedby': ariaDescribedby,
		required = false,
		size = 'md',
		class: className = 'w-full',
		triggerClass = '',
		onValueChange
	}: {
		options: Option[];
		/** The text field's, for a `<label>`. */
		id?: string;
		value?: string;
		name?: string;
		placeholder?: string;
		ariaLabel?: string;
		disabled?: boolean;
		/**
		 * Neutralised but still reachable — `aria-disabled`, never the native `disabled`. Design 1q
		 * makes this law for EVERY neutralised control in the app: a control that is switched off
		 * must still be focusable so it can state its own reason, carried by `aria-describedby`.
		 * Mirrors `Button` and `IconButton`'s prop of the same name.
		 *
		 * The immediate caller is design 1j's parent category selector, which « se neutralise sur
		 * place » on a répartie transaction. Its `disabled` sibling would have been mute, and
		 * CLAUDE.md already records four sightings of that shape.
		 *
		 * A SEPARATE branch below rather than attributes bolted onto the live one, deliberately. The
		 * live path's markup is then untouched by construction — the only way to be sure a fourteen
		 * call-site component did not move — and no combination of bits-ui state can leave a locked
		 * field with an openable list, because there is no bits-ui in the locked branch at all.
		 *
		 * The corollary, from 1q: a control whose neutralisation cannot be explained is not
		 * neutralised, it is removed. So `softDisabled` without an `aria-describedby` is a
		 * half-applied rule.
		 */
		softDisabled?: boolean;
		'aria-describedby'?: string;
		/**
		 * Announces the field as required (`aria-required` on the visible input), and while nothing is
		 * chosen gives that input a validity message (#1990): the browser moves there and says it, as
		 * for the other fields of the form. It deliberately does NOT install a native `required`.
		 *
		 * Forwarded to `Combobox.Root`, `required` lands on bits-ui's hidden mirror input — which
		 * carries `srOnlyStyles` (`transform: translateX(-100%)`, 1x1px, clipped), `aria-hidden="true"`
		 * and `tabindex="-1"`. Chrome finds that input invalid, cannot focus it to report the problem,
		 * and ABORTS THE SUBMIT: no message on screen, nothing in the accessibility tree, only
		 * `An invalid form control with name='...' is not focusable` on a console no user reads. The
		 * button simply does nothing. Measured on the manual-add modal (the app's only hand-entry
		 * path), the new-budget dialog and the linked savings-goal form.
		 *
		 * The server still refuses an empty choice by itself.
		 *
		 * Nor can `required` itself go on the visible `Combobox.Input`: that input holds
		 * the SEARCH TEXT, not the selected value. It is cleared on open while a value is still
		 * selected (see the `$effect` below), and it is non-empty after typing a search that matched
		 * nothing — so it would refuse a valid field and accept an empty one, in that order. The
		 * validity message follows the value instead.
		 */
		required?: boolean;
		/**
		 * Field height. `'md'` is 44px, the app-wide touch-target floor and every existing caller's
		 * behaviour. `'lg'` is 48px, which design 1k requires of every control inside the mobile
		 * sheet — « tous les contrôles passent à 48 px, le plancher de 44 l'emporte sans exception
		 * d'écran ».
		 *
		 * A prop rather than `triggerClass="h-12"`, deliberately: `triggerClass` is APPENDED to a
		 * class string that already contains `h-11`, so which one wins is decided by Tailwind's
		 * generated source order rather than by anything written here. That is precisely the kind of
		 * silent, load-bearing coincidence this repo's notes say not to build on — it would break by
		 * changing height rather than by failing.
		 */
		size?: 'md' | 'lg';
		class?: string;
		triggerClass?: string;
		onValueChange?: (value: string) => void;
	} = $props();

	// The one class string both branches render, so the locked field cannot drift a pixel from the
	// live one. 1j puts the selector in situ precisely so nothing moves at the moment of removal; a
	// second hand-copied class list is how that promise would be lost later, silently.
	const fieldClass = $derived(
		`${size === 'lg' ? 'h-12' : 'h-11'} w-full rounded-xl border border-zinc-200 bg-white pr-8 pl-3 text-sm text-ellipsis text-zinc-900 focus:border-zinc-500 focus:ring-2 focus:ring-zinc-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${triggerClass}`
	);

	let open = $state(false);
	let input = $state<HTMLElement | null>(null);
	// Controls the input's displayed text programmatically.
	// Updated by oninput (user typing) and by $effect on open/close.
	let inputValue = $state('');
	// Tracks the user's current search string for local filtering.
	let searchTerm = $state('');

	const selectedLabel = $derived(options.find((o) => o.value === value)?.label ?? '');

	const filteredOptions = $derived(
		searchTerm.trim() === ''
			? options
			: options.filter((o) => o.label.toLowerCase().includes(searchTerm.toLowerCase()))
	);

	$effect(() => {
		if (input instanceof HTMLInputElement)
			input.setCustomValidity(required && !value ? m.common_combobox_required() : '');
	});

	/** One Escape closes the list alone, not the dialog or the panel around it (as `Select`). */
	function handleKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || !open) return;
		event.preventDefault();
		event.stopPropagation();
		open = false;
	}

	// When the dropdown opens: clear input and search for a fresh start.
	// When it closes: restore the selected label (or empty string).
	$effect(() => {
		if (open) {
			inputValue = '';
			searchTerm = '';
		} else {
			inputValue = selectedLabel;
			searchTerm = '';
			// A label longer than the field is read from its start: written into a focused field, it
			// is left at its end (« F · franc suisse », #1738).
			void tick().then(() => {
				if (input instanceof HTMLInputElement && document.activeElement === input)
					input.setSelectionRange(0, 0);
			});
		}
	});
</script>

{#if softDisabled}
	<!--
		The neutralised field, 1j. Focusable, named, showing what is selected, and unopenable.

		It is a READONLY TEXTBOX and deliberately not a `role="combobox"`, which was the first
		version. A combobox role promises a popup: `aria-expanded="false"` announces "collapsed",
		which invites Alt+Down, and nothing answers. Svelte's own a11y check says the same thing from
		the other end — it demands an `aria-controls`, and the only way to satisfy it here would be to
		point at an id that does not exist. There is no list while this is locked, so the honest
		exposure is a read-only field carrying the chosen category.

		`readonly` rather than `disabled`: the field stays in the tab order and keeps its accessible
		name, which is the whole point of `aria-disabled`. The chevron is drawn but is not a button —
		1q's corollary read forward, since a trigger that could be pressed and did nothing would be a
		control with no reason to state.
	-->
	<div class="relative {className}">
		<input
			type="text"
			readonly
			aria-disabled="true"
			aria-describedby={ariaDescribedby}
			aria-label={ariaLabel ?? placeholder}
			{placeholder}
			value={selectedLabel}
			class="{fieldClass} cursor-default"
		/>
		<span
			class="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-zinc-500"
			aria-hidden="true"
		>
			<Icon name="chevron-down" class="h-4 w-4 shrink-0" />
		</span>
	</div>
{:else}
	<Combobox.Root
		type="single"
		{name}
		{disabled}
		{value}
		bind:open
		{inputValue}
		onValueChange={(v) => {
			value = v;
			onValueChange?.(v);
		}}
	>
		<div class="relative {className}">
			<Combobox.Input
				bind:ref={input}
				{id}
				class={fieldClass}
				aria-describedby={ariaDescribedby}
				aria-label={ariaLabel ?? placeholder}
				aria-required={required ? 'true' : undefined}
				onclick={() => (open = true)}
				onkeydown={handleKeydown}
				placeholder={open ? m.common_combobox_search_placeholder() : placeholder}
				oninput={(e) => {
					inputValue = e.currentTarget.value;
					searchTerm = e.currentTarget.value;
				}}
			/>
			<Combobox.Trigger
				class="absolute inset-y-0 right-0 flex items-center rounded-r-xl pr-3 pl-1 text-zinc-500 hover:text-zinc-600 focus-visible:ring-2 focus-visible:ring-zinc-400 focus-visible:outline-none disabled:pointer-events-none"
				aria-label={m.common_combobox_open_list_aria()}
			>
				<Icon name="chevron-down" class="h-4 w-4 shrink-0" />
			</Combobox.Trigger>
		</div>

		<Combobox.Portal>
			<Combobox.Content
				class="z-50 w-[var(--bits-combobox-anchor-width)] rounded-xl border border-zinc-200 bg-white shadow-sm"
				sideOffset={4}
			>
				<Combobox.Viewport class="max-h-60 overflow-y-auto p-1">
					{#if filteredOptions.length === 0}
						<p class="px-3 py-2 text-sm text-zinc-500" role="status">
							{m.common_combobox_no_results()}
						</p>
					{:else}
						{#each filteredOptions as option (option.value)}
							<Combobox.Item value={option.value} label={option.label} class={listOption}>
								{#snippet children({ selected })}
									{option.label}
									{#if selected}
										<Icon name="check" class="h-4 w-4 shrink-0 text-zinc-500" />
									{/if}
								{/snippet}
							</Combobox.Item>
						{/each}
					{/if}
				</Combobox.Viewport>
			</Combobox.Content>
		</Combobox.Portal>
	</Combobox.Root>
{/if}
