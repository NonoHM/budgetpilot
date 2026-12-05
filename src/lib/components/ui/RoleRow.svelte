<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { DesignationRole } from '$lib/domain/mappingRoles';
	import { roleLabel, spokenExample } from '$lib/domain/columnMappingLabels';
	import Badge from './Badge.svelte';

	/**
	 * One of the four roles, and the answer it currently holds.
	 *
	 * Lacune C. **A registered variant of `ListCard` (brique 3), not a new pattern**, and the three
	 * differences are the whole of the registration: the right slot carries a chevron rather than a
	 * value, the padding is 14 rather than 16, and the role is TRIGGER rather than data-list element.
	 *
	 * **The sentence a reader who skips this docstring will get wrong.** This is a
	 * `<button aria-haspopup="listbox">` that opens a chooser over the same page. `ListCard` proper
	 * is a focusable container that NAVIGATES to a detail. They look alike and they are not alike,
	 * and merging them is the drift the referential exists to catch. The pattern already exists three
	 * times unregistered (settings rows, category rows, filter-bar triggers), which is why it is
	 * being registered from a fourth rather than written inline a fourth time.
	 *
	 * ## The whole row is the target. The chevron is not a second one.
	 *
	 * The chevron is `aria-hidden` and inside the button. A separate chevron button would double the
	 * tab stops for one action and give assistive technology two names for one thing.
	 *
	 * ## 68 px at 390, 56 px at 1280, and why neither is 48
	 *
	 *     68 = 13 top air + 20 line 1 + 4 gap + 18 line 2 + 13 bottom air
	 *     56 = 20 air     + 18 line 1 + 2 gap + 16 line 2
	 *
	 * The product's control heights are 44 and 48, and these are neither, deliberately: **these are
	 * the heights of a two-line ROW, not of a control.** 48 px does not hold a 20 px line and an 18 px
	 * line with air around them. The figure that has to be respected is the touch-target floor, and
	 * 68 exceeds it by 20. The V2 44 px precedence clause is satisfied with no per-screen exception.
	 *
	 * The recapitulatif is a third height, 64, and it is a different thing: no chevron, **neither a
	 * button nor focusable**, because it opens nothing. A row that looks interactive and is not is
	 * worse than a row that looks inert.
	 *
	 * **§3.7 sizes that row at 44 and this is a recorded deviation, not a drift.** 44 holds one line,
	 * and the one line it held was `column · value`, which asserts a relation between a live fact and
	 * a historical one. The recap branch below says why that pairing is false; the height is the
	 * consequence of stating the two facts separately, and the plate's figure was measured against
	 * copy that no longer exists.
	 *
	 * ## Press and open are visually identical, and that is deliberate
	 *
	 * Both are `background:#f4f4f5`. Pressing leads to opening, so the press is a preview of its own
	 * consequence. The DIFFERENCE is in the timing, and it is the reason this component's transition
	 * is conditional rather than constant: **a press eases in over 120 ms, an open is instantaneous.**
	 * A row never animates into a state it did not reach by touch. `prefers-reduced-motion` is
	 * honoured globally in `layout.css` and needs nothing here.
	 *
	 * At 390 there is no `:hover` at all. Press is not hover, and a sticky hover state on a touch
	 * screen leaves the last-tapped row looking permanently half-open.
	 *
	 * ## The accessible name is composed, and it is already correct when focus returns
	 *
	 * « Montant, colonne designee : Montant, exemple moins 24,90 » and the trailing "bouton" is the
	 * ROLE, contributed by the assistive technology: writing it into the label would announce it
	 * twice. The plate's announcement order requires the name to be up to date BEFORE focus comes
	 * back from the sheet, which is a property of the caller's update order rather than of this
	 * component; what this component owes is that the name is derived from the same props as the
	 * visible text, so the two cannot disagree.
	 *
	 * ## There is no disabled state, and a greyed row is a defect
	 *
	 * No file combination produces one. Even with all three required roles taken, Categorie stays
	 * designable, because a column may legitimately carry two roles. This is recorded because the
	 * absence is the kind of thing a future contributor adds "for completeness".
	 */
	let {
		role,
		state,
		optional = false,
		asked = false,
		expanded = false,
		compact = false,
		columnHeader,
		columnIndex,
		sampleValue,
		candidateCount,
		vacatedBy,
		lostHeader,
		interpretation,
		interpretationConfirmed = false,
		signLine,
		busy = false,
		memberChoice = false,
		onOpen
	}: {
		role: DesignationRole;
		state: 'empty' | 'ambiguous' | 'designated' | 'vacated' | 'missingColumn' | 'recap';
		/** Renders the `Optionnel` badge. Required-ness is marked BY EXCEPTION: no asterisks anywhere. */
		optional?: boolean;
		/**
		 * #1265: an optional row the import will still ask about. Keeps the badge and says « Choose a
		 * column » instead of what its absence means, which the next press would contradict.
		 */
		asked?: boolean;
		/** The picker for this row is open. Sets `aria-expanded` and the zinc-100 surface. */
		expanded?: boolean;
		/**
		 * Desktop geometry: 56 px instead of 68, chevron pointing down instead of right.
		 *
		 * A prop rather than a `lg:` breakpoint because the two heights are asserted absolutely by
		 * tests, and a breakpoint-driven height cannot be measured without also driving the viewport.
		 */
		compact?: boolean;
		/** The designated column's header as the FILE writes it. Absent when the header is unreadable. */
		columnHeader?: string | null;
		/** Zero based. Used for the `Colonne N` fallback when the header is unreadable. */
		columnIndex?: number;
		/** The first data row's value in the designated column. Truncates; the header does not. */
		sampleValue?: string;
		candidateCount?: number;
		vacatedBy?: DesignationRole;
		/** The OLD header, quoted, when a remembered column is gone from the new file. */
		lostHeader?: string;
		/**
		 * A third line, 18 px, for the one role whose designation carries a READING and not merely
		 * an identity (Date today; Montant joins it when §9's decimal-separator confirmation lands).
		 *
		 * **PRESENCE decides the row's height, never the VALUE.** `undefined` is the only value that
		 * means "this role never interprets" (68/56, line 3 does not exist). Every other value,
		 * INCLUDING `null`, means "this role interprets and has nothing to show yet" (86/74, line 3
		 * is blank and not drawn: the two lines sit centred). Plate 7c is explicit that the row is 86 px "in every state, including
		 * empty [...] and skeleton" — if height instead followed the VALUE, a Date row would be 68 px
		 * before a column is designated and grow to 86 the moment one is, which is exactly the
		 * one-row jump §9's fixed card height cannot absorb. Getting this backwards is the mistake a
		 * future reader is likeliest to make, because `null` reads as "nothing" everywhere else in
		 * this file (`columnHeader`, `sampleValue`) and is deliberately NOT "nothing" here.
		 */
		interpretation?:
			| {
					raw: string;
					pretty: string;
					order: 'day-first' | 'month-first' | null;
					/** The cell that proves the order, when the file proves it (#1280). */
					evidence?: string | null;
			  }
			| 'inconsistent'
			| 'no-dates'
			| 'empty'
			| null;
		/**
		 * THE CALLER STATES THE ORDER. IT CANNOT BE DERIVED HERE, AND DERIVING IT IS THE BUG.
		 *
		 * Written here rather than only in a commit body, because the next contributor who wants to
		 * simplify the contract will reach for exactly the derivation this replaced: compare `raw`'s
		 * two numeric groups against the day that survived into `pretty`, and whichever matches names
		 * the order. That is wrong on `02/02/2026`, which reads identically both ways, so it returns
		 * day-first whatever the user chose.
		 *
		 * It is not an edge case. `ambiguous` is DEFINED as every component being at or below 12 on
		 * both sides, so a cell whose day equals its month is the ORDINARY ambiguous cell, and the
		 * corpus generator names it as the one that reads the same under both orders. The accessible
		 * name would have lied on the commonest path, to the one person who cannot see the two cards
		 * to check it against.
		 *
		 * Measured 2026-09-16, four cases, one wrong. See `DateOrder` on the server for who decides.
		 *
		 * **`null` is « no day/month order exists », never « unknown ».** A column whose FORMAT settles
		 * its reading (ISO, `proven-shape`) reads the same under both orders, so naming one would be a
		 * claim about a column that makes none. The name then falls back to the plain designated form.
		 */
		/**
		 * Whether the reading in `interpretation` is asserted rather than merely assumed. Ignored
		 * unless `interpretation` is a `{ raw, pretty }` pair — the other four values carry no
		 * reading to confirm. Unconfirmed, line 3 asks and states NO conversion (#1206: no
		 * pre-selection on a decision whose wrong value looks right), and this line never carries
		 * the warning triangle, which stays reserved for `ambiguous`/`missingColumn`.
		 */
		interpretationConfirmed?: boolean;
		/**
		 * #1207 C2c-S1: the Amount row's line 3 while its column carries no minus sign, already composed
		 * (« Sens à choisir », or the answer). Absent on a signed column, which keeps its 68 px row.
		 */
		signLine?: { text: string; open: boolean };
		/**
		 * The screen's import is out: plate 1q B « Envoi », « Les rangées aussi : focusables, non
		 * activables ». `aria-disabled`, never the native attribute, so the row keeps its tab stop and
		 * its name, and the press is swallowed here rather than by the caller, the rule `Button` and
		 * `IconButton` already apply to `softDisabled`. Dimmed exactly as `AccountRow` is in the same
		 * state, because the plate draws the two rows as one kind.
		 */
		busy?: boolean;
		/**
		 * #1278: the row holds a remembered column the member picked themselves, shown as one line,
		 * « Your choice ». No other origin is shown: the column name and its sample are the evidence
		 * (#1278 replaced #1207's `Label · reason`). Its PRESENCE adds 18 px (16 compact), so the row
		 * shrinks when the member's change removes it.
		 */
		memberChoice?: boolean;
		onOpen?: () => void;
	} = $props();

	const provenanceId = $props.id();

	const name = $derived(roleLabel(role));

	/**
	 * A designated column with an unreadable header is named by its position. The raw bytes are NOT
	 * shown here, only in the picker's card: the row is where you check your answer at a glance, and
	 * a line of mojibake in it is noise rather than evidence.
	 */
	const designatedName = $derived(
		columnHeader && columnHeader.trim() !== ''
			? columnHeader
			: m.import_columns_positional_name({ index: (columnIndex ?? 0) + 1 })
	);

	const accessibleName = $derived.by(() => {
		switch (state) {
			case 'ambiguous':
				return m.import_columns_row_aria_candidates({ role: name, count: candidateCount ?? 0 });
			case 'designated': {
				if (interpretation && typeof interpretation === 'object') {
					// #728. The reading sits MID-SENTENCE in both names below (« dates lues jour puis
					// mois »), so it is the in-sentence form and never the sheet option's title, which
					// starts with a capital because it stands alone as a choice.
					const order =
						interpretation.order === null
							? null
							: interpretation.order === 'month-first'
								? m.import_datesheet_reading_in_sentence_month_first()
								: m.import_datesheet_reading_in_sentence_day_first();
					// #1206: unanswered, the name states no order, as line 3 states no conversion.
					if (order !== null && !interpretationConfirmed)
						return m.import_designate_date_row_aria_unconfirmed({ header: designatedName });
					// #645. CONFIRMED, by an answer or by the file's own proof: the name keeps the
					// reading and adds the first row under it, which is what line 3 shows. It used to
					// fall through to « exemple 01/02/2026 », so the reading left the name at the moment
					// a screen-reader user gave it, while a sighted user kept reading it on line 3.
					if (order !== null)
						return m.import_designate_date_row_aria_confirmed({
							header: designatedName,
							order,
							pretty: interpretation.pretty
						});
				} else if (interpretation === 'no-dates') {
					return m.import_designate_date_row_aria_no_dates({ header: designatedName });
				} else if (interpretation === 'empty') {
					return m.import_designate_date_row_aria_empty({ header: designatedName });
				}
				return m.import_columns_row_aria_designated({
					role: name,
					header: designatedName,
					value: spokenExample(sampleValue ?? '')
				});
			}
			case 'vacated':
				return m.import_columns_row_aria_vacated({
					role: name,
					vacatedBy: vacatedBy ? roleLabel(vacatedBy) : ''
				});
			case 'missingColumn':
				return m.import_columns_row_aria_missing({ role: name, header: lostHeader ?? '' });
			default:
				return m.import_columns_row_aria_empty({ role: name });
		}
	});

	// Presence, not value: see the `interpretation` prop's own docstring for why `null` counts.
	const isInterpretingRow = $derived(interpretation !== undefined || signLine !== undefined);
	const signLineId = `${provenanceId}-sign`;
	const describedBy = $derived(
		[memberChoice ? provenanceId : null, signLine ? signLineId : null].filter(Boolean).join(' ') ||
			undefined
	);
	const heightClass = $derived(
		compact
			? isInterpretingRow
				? memberChoice
					? 'h-[90px]'
					: 'h-[74px]'
				: memberChoice
					? 'h-[72px]'
					: 'h-14'
			: isInterpretingRow
				? memberChoice
					? 'h-[104px]'
					: 'h-[86px]'
				: memberChoice
					? 'h-[86px]'
					: 'h-[68px]'
	);
	const nameClass = $derived(compact ? 'text-[14px] font-semibold' : 'text-[15px] font-semibold');
	const answerClass = $derived(compact ? 'text-[12.5px]' : 'text-[13px]');
	const interpretationLineClass = $derived(compact ? 'text-[12.5px]' : 'text-[13px]');
</script>

{#snippet warningTriangle()}
	<svg
		viewBox="0 0 16 16"
		class="h-[13px] w-[13px] shrink-0 text-zinc-600"
		fill="none"
		aria-hidden="true"
	>
		<path
			d="M8 2.5 15 14.5H1L8 2.5Z"
			stroke="currentColor"
			stroke-width="1.5"
			stroke-linejoin="round"
		/>
		<path d="M8 6.5v3.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
		<circle cx="8" cy="12" r="0.75" fill="currentColor" />
	</svg>
{/snippet}

{#snippet provenanceLine()}
	<!-- Fixed words, no file text: it fits one line in both languages, and `aria-describedby` names it. -->
	<span
		id={provenanceId}
		data-provenance
		class="block h-4 min-w-0 truncate text-[12px] leading-4 text-zinc-500"
	>
		{m.import_columns_member_choice()}
	</span>
{/snippet}

{#snippet answer()}
	{#if state === 'designated'}
		<span class="flex min-w-0 items-center gap-1.5">
			<!-- shrink-0: the header is the identifier that tells `Date operation` from `Date valeur`. -->
			<span class="shrink-0 {answerClass} font-semibold text-zinc-700">{designatedName}</span>
			<span class="h-[3px] w-[3px] shrink-0 rounded-full bg-zinc-300" aria-hidden="true"></span>
			<!-- min-w-0 + ellipsis: THIS is the half that truncates. -->
			<span
				class="min-w-0 flex-1 overflow-hidden {answerClass} overflow-ellipsis whitespace-nowrap text-zinc-600"
			>
				{sampleValue}
			</span>
		</span>
	{:else if state === 'ambiguous'}
		<span class="flex min-w-0 items-center gap-1.5">
			{@render warningTriangle()}
			<span class="truncate {answerClass} font-semibold text-zinc-700">
				{m.import_columns_row_candidates({ count: candidateCount ?? 0 })}
			</span>
		</span>
	{:else if state === 'vacated'}
		<!-- Never `Choisir une colonne` here: the row would read as having emptied itself. -->
		<span class="truncate {answerClass} font-semibold text-zinc-700">
			{m.import_columns_row_vacated({ role: vacatedBy ? roleLabel(vacatedBy) : '' })}
		</span>
	{:else if state === 'missingColumn'}
		<span class="flex min-w-0 items-center gap-1.5">
			{@render warningTriangle()}
			<span class="truncate {answerClass} font-semibold text-zinc-700">
				{m.import_columns_row_missing({ header: lostHeader ?? '' })}
			</span>
		</span>
	{:else if optional && !asked}
		<!-- A consequence, not a warning: no triangle, no tint, zinc-500. -->
		<!-- Each optional role says what its absence MEANS: Category's sentence on the Currency row
		     (#1213) told the reader their transactions would arrive uncategorised. -->
		<span class="truncate {answerClass} text-zinc-500">
			{role === 'currency'
				? m.import_columns_row_currency_empty()
				: m.import_columns_row_category_empty()}
		</span>
	{:else}
		<span class="truncate {answerClass} text-zinc-500">{m.import_columns_row_empty()}</span>
	{/if}
{/snippet}

<!--
	Line 3, the only line this component gives no truncation rule: a wrap here breaks the 86 px
	invariant, so every span is `whitespace-nowrap` by contract rather than `truncate`. 7c measured
	the longest French variant at ~262 px against 320/370 available, so this is safe without an
	ellipsis. No `warningTriangle` on any branch here — 7n withdrew it from this line because it was
	already registered for `ambiguous`'s "plusieurs candidates" and would carry two meanings on one
	screen; that snippet keeps firing for `ambiguous`/`missingColumn` above, untouched.

	A `{raw, pretty}` pair is split into three spans from the ALREADY-RENDERED localized sentence
	(never re-typed) by locating `pretty` inside it: this is the one way to recolour part of a
	catalogue string without a second, hand-maintained copy of its punctuation, and it degrades to
	one span (no split) if `pretty` cannot be found in it, which cannot happen for either of these
	two keys but is handled rather than assumed.
-->
{#snippet interpretationLine()}
	{#if signLine}
		<span
			id={signLineId}
			class="{interpretationLineClass} whitespace-nowrap {signLine.open
				? 'font-semibold text-zinc-700'
				: 'text-zinc-500'}"
			data-testid="amount-sign-line"
		>
			{signLine.text}
		</span>
	{:else if interpretation && typeof interpretation === 'object'}
		<!-- #1280: line 2 already prints the raw cell, so line 3 never repeats it. A proof is named
		     only when it is another cell than the one line 2 prints. -->
		{@const evidence = interpretation.evidence}
		{@const text =
			evidence && !interpretation.raw.trim().startsWith(evidence)
				? m.import_designate_date_reading_proof({ pretty: interpretation.pretty, evidence })
				: interpretation.pretty}
		{@const splitAt = text.indexOf(interpretation.pretty)}
		{#if !interpretationConfirmed}
			<span class="{interpretationLineClass} font-semibold whitespace-nowrap text-zinc-700">
				{m.import_designate_date_order_open()}
			</span>
		{:else if splitAt === -1}
			<span class="{interpretationLineClass} whitespace-nowrap text-zinc-500">{text}</span>
		{:else}
			<span class="{interpretationLineClass} whitespace-nowrap text-zinc-500">
				{text.slice(0, splitAt)}
			</span><span class="{interpretationLineClass} font-semibold whitespace-nowrap text-zinc-700">
				{interpretation.pretty}
			</span><span class="{interpretationLineClass} whitespace-nowrap text-zinc-500">
				{text.slice(splitAt + interpretation.pretty.length)}
			</span>
		{/if}
	{:else if interpretation === 'inconsistent'}
		<span class="{interpretationLineClass} font-semibold whitespace-nowrap text-zinc-700">
			{m.import_designate_date_reading_inconsistent()}
		</span>
	{:else if interpretation === 'no-dates'}
		<span class="{interpretationLineClass} font-semibold whitespace-nowrap text-zinc-700">
			{m.import_designate_date_reading_no_dates()}
		</span>
	{:else if interpretation === 'empty'}
		<span class="{interpretationLineClass} font-semibold whitespace-nowrap text-zinc-700">
			{m.import_designate_date_reading_empty()}
		</span>
	{/if}
{/snippet}

<!--
	THE SKELETON STATE IS GONE, and its removal is a finding rather than a tidy-up (Planche 5f).

	It was built here, on a screen that structurally cannot show it: these rows exist because the file
	is already read in memory, so there is no instant at which the structure is known and the content
	absent. Its `analysing` prop was set by NO ROUTE, which is this repository's own check on any
	state, prop or branch: name the route that produces it, or it is drafted rather than built.

	Brique 9's skeleton now lives where that instant does exist, at `/imports` on arrival from an
	import, which is a server write followed by a list re-read. See `ImportCardSkeleton.svelte`.
-->
{#if state === 'recap'}
	<!--
		Read only. Neither a button nor focusable, because it opens nothing.

		## TWO FACTS, never one pairing, and that is what makes this 64 px rather than the plate's 44

		The plate draws one line, `Date operation · 24/06/2026`, and the middot in it asserts that the
		column named produced the value shown. It does not. The column is read LIVE from the
		correspondance and the value comes from the transactions one import left behind, so the moment
		a correspondance is corrected the two halves belong to different readings and the row states a
		relation that never held. Finding A8, and it lands on the one screen a user opens to work out
		which of two identical import rows to delete.

		The repair is not a caption. A caption sits under the card and the pairing is inside it, so the
		sentence would deny what the row above it still draws. Each fact carries its own label instead,
		on its own line, which costs one line and makes the row 64.

		The labels are per row rather than stated once as column headings, and that is a decision about
		the reading order as much as the geometry. These rows are `div`s with no accessible name of
		their own, so a screen reader reads them linearly: column headings would need real table
		semantics to reach it, and this repository already carries one unregistered table (#332). A
		labelled sentence per line is correct in both channels with no new pattern.

		**The value fact is stated only when there is a value.** A batch whose transactions are gone
		gives every role an empty sample, and « Lu par cet import : » with nothing after it is a label
		doing a fact's job.
	-->
	<!-- #1207: 64, or 83 with the « Your choice » line (one 16 px line and its 3 px gap). Like the column
	     fact above it, the line describes the correspondance as it is NOW (#379). -->
	<div class="flex {memberChoice ? 'h-[83px]' : 'h-16'} flex-col justify-center gap-[3px]">
		<span class="h-[18px] truncate text-[13px] leading-[18px] font-semibold text-zinc-900">
			{name}
		</span>
		{#if columnIndex === undefined}
			<!--
				A role that holds NO column, in a read only recap. `designatedName` falls back to
				`Colonne N` when there is no header, which is right for a designated column with an
				unreadable one and a lie here: it would tell the user their categories were read from
				column 1 of a file that never had a category column. Catégorie says so in its own
				words; a required role with no column says nothing rather than something false.
			-->
			{#if role === 'category'}
				<span class="h-4 truncate text-[12.5px] leading-4 text-zinc-500">
					{m.import_columns_row_category_empty()}
				</span>
			{/if}
		{:else}
			<span class="h-4 truncate text-[12.5px] leading-4 text-zinc-600">
				{m.import_columns_recap_column_fact({ column: designatedName })}
			</span>
			{#if sampleValue}
				<span class="h-4 truncate text-[12.5px] leading-4 text-zinc-600">
					{m.import_columns_recap_value_fact({ value: sampleValue })}
				</span>
			{/if}
		{/if}
		{#if memberChoice}
			{@render provenanceLine()}
		{/if}
	</div>
{:else}
	<button
		type="button"
		aria-haspopup="listbox"
		aria-expanded={expanded}
		aria-label={accessibleName}
		aria-describedby={describedBy}
		aria-disabled={busy ? 'true' : undefined}
		class="flex w-full {heightClass} items-center gap-2.5 text-left focus-visible:ring-4 focus-visible:ring-zinc-400 focus-visible:ring-offset-2 focus-visible:ring-offset-white focus-visible:outline-none {expanded
			? 'bg-zinc-100 transition-none'
			: 'bg-transparent transition-colors duration-[120ms] ease-out active:bg-zinc-100'} {busy
			? 'cursor-default opacity-45'
			: ''}"
		onclick={() => {
			if (busy) return;
			onOpen?.();
		}}
	>
		<span class="flex min-w-0 flex-1 flex-col gap-1">
			<span class="flex h-5 items-center gap-1.5">
				<span class="{nameClass} text-zinc-900">{name}</span>
				{#if optional}
					<Badge tone="neutral" shape="rounded">{m.import_columns_optional_badge()}</Badge>
				{/if}
			</span>
			<span class="flex h-[18px] min-w-0 items-center">{@render answer()}</span>
			{#if interpretation != null || signLine != null}
				<!--
					The row keeps its interpreting height whatever the value (see the prop's docstring),
					but a blank line 3 is not drawn: the two lines then sit centred in the row instead of
					leaving 18 px of air under them (owner, 2026-12-05: « l'onglet Date est décalé »).
				-->
				<!--
					BLOCK, NOT FLEX, AND THAT IS A BUG FIX RATHER THAN A STYLE PREFERENCE. The three spans of
					line 3 exist only to colour one sentence, and a flex container makes each of them a flex
					ITEM, which trims its own leading and trailing whitespace at render. The text was correct
					in the DOM ("01/02/2026 -> ", "1 fevrier 2026", " . Confirmer") and DREW as
					"01/02/2026 ->1 fevrier 2026. Confirmer", with both spaces gone.
					Found by looking at the running screen: no assertion on text content could see it,
					because the content was never wrong. Ordinary inline flow restores the spacing and the
					explicit line-height keeps the 18 px line box the invariant needs.
				-->
				<span class="block h-[18px] min-w-0 leading-[18px]">{@render interpretationLine()}</span>
			{/if}
			{#if memberChoice}
				{@render provenanceLine()}
			{/if}
		</span>
		<!-- Decorative. The row is the target; this is not a second one. -->
		{#if compact}
			<svg
				viewBox="0 0 16 16"
				class="h-[15px] w-[15px] shrink-0 text-zinc-400"
				fill="none"
				aria-hidden="true"
			>
				<path
					d="M4 6l4 4 4-4"
					stroke="currentColor"
					stroke-width="1.6"
					stroke-linecap="round"
					stroke-linejoin="round"
				/>
			</svg>
		{:else}
			<svg
				viewBox="0 0 16 16"
				class="h-4 w-4 shrink-0 text-zinc-400"
				fill="none"
				aria-hidden="true"
			>
				<path
					d="M6 4l4 4-4 4"
					stroke="currentColor"
					stroke-width="1.6"
					stroke-linecap="round"
					stroke-linejoin="round"
				/>
			</svg>
		{/if}
	</button>
{/if}

<style>
	/*
	 * Brique 9's 1.6 s pulse. `Skeleton.svelte` carries a byte-identical scoped copy of this rule,
	 * and folding the two into one `layout.css` utility is a separate change rather than a tidy-up
	 * done in passing: `Skeleton.svelte.spec.ts` asserts the SCOPED reduced-motion declaration by
	 * walking `document.styleSheets`, so moving it global turns that spec red for a reason nothing
	 * to do with this component. Filed rather than done silently.
	 *
	 * The reduced-motion guard itself is global (`layout.css`) and covers this without a media query
	 * here, which is why there is not one.
	 */
	.skeleton-pulse {
		animation: role-row-skeleton-pulse 1.6s ease-in-out infinite;
	}

	@keyframes role-row-skeleton-pulse {
		0%,
		100% {
			opacity: 1;
		}
		50% {
			opacity: 0.55;
		}
	}
</style>
