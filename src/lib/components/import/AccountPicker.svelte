<script lang="ts" module>
	export interface AccountPickerOption {
		id: string;
		/** The account's display name. Unique per user, editable, never a lookup key. */
		name: string;
		/**
		 * The last four characters of the IBAN or account number, never the full identifier.
		 *
		 * `null` when the files have never carried one, which is a real and ordinary state rather
		 * than missing data: the option then reads its transaction count alone (#1290).
		 */
		discriminant?: string | null;
		transactionCount: number;
		/** The ISO code the account holds (#600). Optional only for hosts that predate it. */
		currency?: string;
	}

	/**
	 * An account the currency refusal rules out (#600): drawn muted here, never posted by the host
	 * (#1376). One predicate for both, so the screen and the guard cannot disagree.
	 */
	export function ruledOutBy(
		declaredCurrency: string | null | undefined,
		option: Pick<AccountPickerOption, 'currency'>
	): boolean {
		return (
			declaredCurrency != null && option.currency != null && option.currency !== declaredCurrency
		);
	}

	let idCounter = 0;
</script>

<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import Button from '$lib/components/Button.svelte';

	/**
	 * The panel the account row opens.
	 *
	 * ## This is brique 10, not a new brique, and the plate settles that rather than this file
	 *
	 * 6f audits the assembly and registers NOTHING: « Le sélecteur de compte est un assemblage de
	 * deux choses existantes. » The trigger is the designation row, whose fourth usage this is and
	 * which adds no new trait; the panel is brique 10 « existant, tel quel », with two CLAUSES to
	 * inscribe on it: the two-line option and the pinned footer action.
	 *
	 * A dedicated « AccountPicker » brique was considered and **rejected in the plate itself**:
	 * « Ce serait la brique 10 plus une rangée. Une brique par écran est précisément la dérive que
	 * le référentiel a été écrit pour arrêter. » This file honours that ruling rather than
	 * contradicting it: it registers no brique. It is the same kind of thing `ColumnPicker.svelte`
	 * already is on this very screen, whose own docstring calls itself « a brique-15 bottom sheet
	 * holding a brique-10 listbox » — a file composing briques, inscribing none.
	 *
	 * ## Why not `FilterDropdown.svelte`, which IS the other three usages of brique 10
	 *
	 * Measured rather than assumed: `<FilterDropdown` occurs exactly THREE times in `src/`, and the
	 * plate says « les trois autres Dropdown du produit ». So that component is brique 10's other
	 * incarnation, and reusing it was the first thing tried.
	 *
	 * It fuses a trigger and a panel, and the trigger is the half that cannot be reused. Its own
	 * comment says so: « 34px is the referential's DESKTOP control height, and this component is
	 * desktop-only … If it is ever rendered below `lg`, this needs `h-11 lg:h-[34px]` and a fresh
	 * measurement. » The account row is 68 px at 390 and its panel is sized at BOTH widths by 6h
	 * (358 at 390, 372 at 1280, in both cases the trigger's own width). Widening the one component
	 * whose comment forbids that width is the wrong axis to widen.
	 *
	 * It also carries filter semantics a statement's account has no meaning for: a « Toutes » return
	 * row its docstring pins as « not conditional: it is there even with a single option », a clear
	 * « × », and per-option counts in the trailing slot this design gives to a tick. A statement
	 * comes from one account and from exactly one; there is nothing to return to.
	 *
	 * **The honest follow-up, recorded rather than done here:** the panel body of the two is now
	 * genuinely the same object, and extracting it so all four usages share one implementation is
	 * the change that would make the plate's « exemplaires plutôt qu'exceptionnels » true in code as
	 * well as in the référentiel. It touches the /transactions filter bar, whose e2e pins measured
	 * contrast values, so it is its own commit and not a fifth part of this one.
	 *
	 * `PeriodFilter.svelte` is the precedent for the split and states the rule this obeys: a SIBLING
	 * when the interaction model differs, a variant when it does not. Its model differs (free-text
	 * date inputs cannot be listbox options). This one's does not differ at all, which is exactly
	 * why its keyboard model below is FilterDropdown's, verbatim.
	 *
	 * ## The two clauses, and what each is for
	 *
	 * **The second line goes INTO the accessible name.** Not `aria-describedby`. A description can
	 * be switched off in a screen reader's settings, and switching it off here removes the only
	 * thing separating two accounts at one bank, which reconstitutes the repaired defect inside
	 * speech synthesis. This is the OPPOSITE treatment from the row's provenance hint, which is
	 * genuinely supplementary. Same two lines, opposite treatment, for one reason: what the user
	 * must not lose is what tells two things apart.
	 *
	 * **The footer action is outside `role="listbox"`.** A listbox's children must be options and
	 * this is not one, so counting it in would announce one destination too many. It is the exact
	 * structural move 5d already made on this screen when it lifted the header-row switch out of
	 * the columns listbox without touching a single item. Tab reaches it, arrows never do, and it
	 * is the panel's LAST tab stop.
	 *
	 * ## No search field, and the threshold is written down rather than intuited
	 *
	 * 6f: a user has two to eight accounts, and filtering eight lines is slower than reading them.
	 * Brique 14 exists and waits for a measurement above TWELVE accounts rather than for an
	 * intuition. `maxVisible` bounds the scroll, not the list.
	 */
	let {
		open = false,
		options,
		selectedId = null,
		panelId,
		maxVisible = 5,
		initialFocus = 'list',
		allowCreate = true,
		onChoose,
		onClose,
		onCreate,
		declaredCurrency = null,
		inline = false
	}: {
		open?: boolean;
		/**
		 * #1290: the panel drawn IN the page, as the body of `AccountStep`, rather than anchored under
		 * the row. In flow, unbounded (the page scrolls, not the list), the listbox a Tab stop of its
		 * own, and nothing focused by script on arrival: the step's heading holds the focus.
		 */
		inline?: boolean;
		options: readonly AccountPickerOption[];
		/**
		 * The currency the file declared, when the panel is open after the currency refusal (#600).
		 * Accounts held in another currency keep their place and stay choosable, drawn in zinc-500:
		 * #476's offer lists every destination, and muting is what the refusal proved, no more.
		 */
		declaredCurrency?: string | null;
		/** The account currently chosen, so the panel can open ON it rather than on the first. */
		selectedId?: string | null;
		/** Must match the row's `aria-controls`, so the trigger names the thing it opens. */
		panelId?: string;
		/**
		 * Options visible before the list scrolls. 6k's figure is 5, and it is a prop only so a test
		 * can reach the scrolling case without building a fixture of six accounts every time.
		 */
		maxVisible?: number;
		/**
		 * Where the focus lands when the panel opens.
		 *
		 * `list` is the ordinary case and stays the default. `footer` is the return from the create
		 * sheet: a user who cancelled a creation came FROM the footer action, and putting them back
		 * on the list would move them somewhere they did not leave. It is also what an empty panel
		 * gets whatever the caller asked for, because there is no list to focus and a focus call on
		 * nothing leaves the whole panel unreachable from the keyboard.
		 */
		initialFocus?: 'list' | 'footer';
		/**
		 * Whether this host can offer to create an account.
		 *
		 * True on the designation screen. On `/import`, true in the currency-refusal state only
		 * (#741), where the refusal asks for an account in a currency the user may hold none of, and
		 * false on the plain account question, which lists every destination the user holds. The
		 * alternative to a prop was to render the action anyway and leave it inert, which is a dead
		 * control shipped inside the fix for a dead end.
		 *
		 * **This is a REFERENTIAL GAP wearing a prop.** The account question is a row, this panel, a
		 * create sheet and the focus choreography that makes the three one control, and that
		 * choreography lives inside `ColumnDesignationScreen.svelte` and, since #741, a second copy
		 * in `/import/+page.svelte`, rather than in a brique of its own. The request both copies send
		 * is one function (`requestAccountCreation`); the choreography is still two, which is how
		 * three expressions of one rule end up agreeing by review. Extracting it edits the
		 * designation screen's focus paths, which #741 does not otherwise touch.
		 */
		allowCreate?: boolean;
		onChoose?: (accountId: string) => void;
		onClose?: () => void;
		onCreate?: () => void;
	} = $props();

	idCounter += 1;
	const uid = `account-picker-${idCounter}`;

	let listEl = $state<HTMLElement | null>(null);
	let footerEl = $state<HTMLButtonElement | null>(null);
	let leadEl = $state<HTMLElement | null>(null);
	/** The create action, plain footer or leading button, wherever it is drawn. */
	const focusCreate = () => (footerEl ?? leadEl?.querySelector('button'))?.focus();
	let panelEl = $state<HTMLElement | null>(null);
	let activeIndex = $state(-1);

	const selectedIndex = $derived(options.findIndex((option) => option.id === selectedId));

	/**
	 * Focus enters the panel on the LISTBOX, which is what makes `aria-activedescendant` legal: the
	 * attribute has to sit on the focused element, and neither a `<button>` nor a `<li>` may carry
	 * it. The active row starts on the SELECTED option and not on the first, per 6k: opening on the
	 * first leaves the arrow keys somewhere the user did not put them, so a confirming press changes
	 * the value it was meant to confirm.
	 */
	$effect(() => {
		if (!open) {
			activeIndex = -1;
			return;
		}
		activeIndex = selectedIndex;
		if (inline) {
			if (allowCreate && initialFocus === 'footer') focusCreate();
			return;
		}
		// The empty panel forces the footer whatever was asked, because there is no list: a focus
		// call on null is silent, and the panel would open with the focus still outside it.
		if (allowCreate && (initialFocus === 'footer' || options.length === 0)) focusCreate();
		else if (options.length > 0) listEl?.focus();
		// Nothing inside the panel can take the focus: no options, and no action because this host
		// cannot offer one. The panel itself does, so it is never opened with the focus left outside
		// it, which is a control the keyboard can neither reach nor leave. The empty list used to be
		// covered by forcing the footer, and `allowCreate: false` is what removes it from under that
		// guard.
		else panelEl?.focus();
	});

	const activeId = $derived(activeIndex >= 0 ? `${uid}-option-${activeIndex}` : undefined);

	/**
	 * The whole second line, as ONE catalogue string rather than a fragment joined here.
	 *
	 * The separator is copy: it sits between a masked identifier and a count, and a translator has
	 * to be able to see both sides of it. Composing it in the component would leave the catalogue
	 * holding two halves of a sentence neither of which reads as one.
	 */
	function secondaryOf(option: AccountPickerOption): string {
		// #1290: the count alone, never an internal term for the missing identifier.
		if (!option.discriminant)
			return option.transactionCount === 1
				? m.accounts_tx_count_one({ count: 1 })
				: m.accounts_tx_count_many({ count: option.transactionCount });
		return option.transactionCount === 1
			? m.import_account_option_detail_one({
					fragment: option.discriminant,
					count: option.transactionCount
				})
			: m.import_account_option_detail_many({
					fragment: option.discriminant,
					count: option.transactionCount
				});
	}

	/**
	 * WHETHER THE SECOND LINE LEADS WITH THE CURRENCY (#600, a private
	 * Claude Design canvas).
	 *
	 * Whenever the destinations do NOT all hold one currency, on every host of this panel, and in
	 * the refusal state whatever they hold. The general rule rather than « only after the refusal »:
	 * the currency is a property of the account being chosen, and a user holding a USD and a EUR
	 * account needs it on the FIRST question as much as after a refusal, which is also what stops
	 * the refusal from happening. Never for a user whose accounts all share one currency, where
	 * « EUR » on every line says nothing. The refusal state keeps it even then, because the sentence
	 * above names a currency and a panel of USD accounts has to say that none of them is in it.
	 *
	 * DEVIATIONS FROM THE CANVAS, each kept for a reason recorded elsewhere rather than redrawn here:
	 * - the accessible name reads « Compte courant, EUR, ···0185 · 42 transactions », where the
	 *   canvas writes a comma before the count: the second line is ONE catalogue string
	 *   (`secondaryOf`), and splitting it for the name would put a second joining rule beside it;
	 * - the panel keeps brique 10 as registered (the trigger's own width per 6h, the zinc-900
	 *   border, no shadow), where the canvas draws it 310 px wide with a zinc-200 border and a
	 *   shadow: the canvas is about the options, and repainting the panel is a referential change.
	 */
	const leadsWithCurrency = $derived(
		declaredCurrency != null ||
			new Set(options.map((option) => option.currency).filter(Boolean)).size > 1
	);

	/**
	 * No account in the currency asked for: creating one is the only way forward, so it is the
	 * primary action, named with the currency (critique 2026-12-04, #1511).
	 */
	const createLeads = $derived(
		inline &&
			declaredCurrency != null &&
			!options.some((option) => option.currency === declaredCurrency)
	);

	/** An account the currency refusal rules out: drawn muted, never removed. */
	function isMuted(option: AccountPickerOption): boolean {
		return ruledOutBy(declaredCurrency, option);
	}

	/** Both lines, because the second one may not be a description. See the docstring. */
	function nameOf(option: AccountPickerOption): string {
		return leadsWithCurrency && option.currency
			? `${option.name}, ${option.currency}, ${secondaryOf(option)}`
			: `${option.name}, ${secondaryOf(option)}`;
	}

	function choose(index: number): void {
		const option = options[index];
		if (!option) return;
		onChoose?.(option.id);
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			// Clamped, not modulo, following FilterDropdown: wrapping past the end silently moves the
			// user to the other end of a list they cannot see all of.
			activeIndex = Math.min(activeIndex + 1, options.length - 1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			activeIndex = Math.max(activeIndex - 1, 0);
		} else if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			choose(activeIndex);
		} else if (event.key === 'Escape') {
			// Stopped ONLY while the panel is open, so a closed panel never swallows the screen's own
			// Escape. The value does not change: 6k's « Fermeture sans choix ».
			event.stopPropagation();
			onClose?.();
		}
	}
</script>

{#if open}
	<!--
		Absolutely positioned, and that is load bearing rather than stylistic. An in-flow panel is
		what silently ate a first-time user's first save for a whole chantier: pressing the mouse on
		a control below moves focus out, the panel closes, everything under it jumps up, and the
		mouse-up lands on whatever slid underneath. See the long comment at TagPicker.svelte:131.

		`left-0 right-0` rather than a width: 6h sizes the panel at the TRIGGER's own width at both
		widths (358 at 390, 372 at 1280), so it is expressed as the trigger's width rather than as
		two numbers that would have to be kept in step with the row by hand.

		radius 12, black border, 160 ms open: brique 10 unchanged, none of these values moves.
	-->
	<div
		bind:this={panelEl}
		id={panelId}
		tabindex="-1"
		data-testid="account-panel"
		class={inline
			? ''
			: 'absolute top-full right-0 left-0 z-20 mt-1 overflow-hidden rounded-xl border border-zinc-900 bg-white motion-safe:animate-[fade-in_160ms_ease-out]'}
	>
		{#if options.length > 0}
			<!--
				`--row-h` carries the two-line option's measured height so the scroll bound stays one
				expression rather than a pair of pixel literals per breakpoint. maxVisible + 0.5 is 6k's
				rule made arithmetic: the sixth option is HALF CUT and not hidden, because a clean edge
				at the fifth row is a claim that there are five accounts.
			-->
			<ul
				bind:this={listEl}
				role="listbox"
				tabindex={inline ? 0 : -1}
				aria-label={m.import_account_row_label()}
				aria-activedescendant={activeId}
				onkeydown={onKeydown}
				style:--row-h="56px"
				style:--rows={String(maxVisible + 0.5)}
				class={inline
					? 'flex flex-col gap-2 rounded-[16px] focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-4'
					: 'overflow-y-auto focus:outline-none lg:[--row-h:48px]'}
				style:max-height={inline ? undefined : 'calc(var(--rows) * var(--row-h))'}
			>
				{#each options as option, index (option.id)}
					<!--
						Keyboard interaction is handled entirely on the listbox through
						aria-activedescendant (WAI-ARIA APG, "Collection with aria-activedescendant"), so
						these rows are never independently focusable and no keydown handler applies here.
						Same pattern and same suppression as FilterDropdown's and TagPicker's option rows.
					-->
					<!-- svelte-ignore a11y_click_events_have_key_events -->
					<li
						id="{uid}-option-{index}"
						role="option"
						aria-selected={option.id === selectedId}
						aria-label={nameOf(option)}
						class="flex cursor-pointer items-center gap-3 px-4
							{inline
							? `min-h-[72px] rounded-[14px] border-[1.5px] py-3 transition-transform duration-150 ease-out motion-safe:active:scale-[0.98] ${option.id === selectedId ? 'border-zinc-900 ring-2 ring-zinc-900' : 'border-zinc-300'} ${index === activeIndex ? 'bg-zinc-100' : 'bg-white lg:hover:bg-zinc-50'}`
							: `h-14 lg:h-12 ${index === activeIndex ? 'bg-zinc-100' : ''}`}"
						onmousedown={(event) => event.preventDefault()}
						onclick={() => choose(index)}
						onmouseenter={() => (activeIndex = index)}
					>
						<span class="flex min-w-0 flex-1 flex-col justify-center">
							<span
								class="font-semibold {inline
									? 'text-[17px] leading-6 break-words'
									: 'truncate text-[13.5px]'} {isMuted(option) ? 'text-zinc-500' : 'text-zinc-900'}"
							>
								{option.name}
							</span>
							<!--
								Never zinc-400: at 11.5 px it fails contrast. zinc-500 on white is about
								4.8:1, with no margin to give away. The muted name above uses the same
								zinc-500, for the same reason.
							-->
							<!-- Wrapped in the step, never cut: the name is what is being chosen (AISVS C9.2.2). -->
							<span
								class={inline
									? 'text-[15px] leading-[22px] break-words text-zinc-600'
									: 'truncate text-[11.5px] text-zinc-500'}
							>
								{#if leadsWithCurrency && option.currency}<span
										class="font-semibold {isMuted(option) ? '' : 'text-zinc-900'}"
									>
										{option.currency}
									</span>&#32;·&#32;{/if}{secondaryOf(option)}
							</span>
							{#if inline && option.id === selectedId}
								<!-- As on the sign step (critique A2): the ring alone reads « selected », this says it
								     is the answer in force. -->
								<span class="text-[12.5px] font-medium text-zinc-600">
									{m.import_designate_amount_sign_current()}
								</span>
							{/if}
						</span>
						{#if option.id === selectedId}
							<!-- A check, not merely a zinc-100 ground: a ground alone is information
							     carried by colour. -->
							<svg
								class="size-4 shrink-0 text-zinc-500"
								viewBox="0 0 16 16"
								fill="none"
								aria-hidden="true"
							>
								<path
									d="M2.5 8 6.5 12 13.5 4"
									stroke="currentColor"
									stroke-width="1.6"
									stroke-linecap="round"
									stroke-linejoin="round"
								/>
							</svg>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}

		<!--
			OUTSIDE the listbox and after it, so Tab reaches it last and the arrows never do. 48 px at
			both widths: 6h calls it the preferred value and says nothing compresses it. The 1 px rule
			is what separates an action from the options above it; with no options above, there is
			nothing to separate it from, which is the empty-panel cell.
		-->
		{#if allowCreate && createLeads}
			<div bind:this={leadEl} class="mt-4">
				<Button class="w-full" size="lg" onclick={() => onCreate?.()}>
					{m.import_account_create_in({ currency: declaredCurrency ?? '' })}
				</Button>
			</div>
		{:else if allowCreate}
			<button
				bind:this={footerEl}
				type="button"
				class="flex w-full items-center gap-2 text-left font-semibold
				{inline ? 'mt-2 min-h-12 rounded-lg px-2 text-[15px]' : 'h-12 px-4 text-[13.5px]'}
				text-zinc-900 focus-visible:ring-2 focus-visible:ring-white
				focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-400 focus-visible:outline-none active:bg-zinc-100 lg:hover:bg-zinc-50
				{options.length > 0 && !inline ? 'border-t border-zinc-200' : ''}"
				onclick={() => onCreate?.()}
			>
				<svg
					class="size-4 shrink-0 text-zinc-500"
					viewBox="0 0 16 16"
					fill="none"
					aria-hidden="true"
				>
					<path
						d="M8 3.5v9M3.5 8h9"
						stroke="currentColor"
						stroke-width="1.5"
						stroke-linecap="round"
					/>
				</svg>
				{m.import_account_new()}
			</button>
		{/if}
	</div>
{/if}
