<script lang="ts" module>
	/** bcrypt's limit, held by the server (`auth/passwordPolicy.ts`), said here before the form is sent. */
	const MAX_BYTES = 72;
	const RATE_AFTER_MS = 120;
	/** A screen reader hears the rating once typing pauses, not at every key. */
	const ANNOUNCE_AFTER_MS = 1000;
</script>

<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import type { Strength, Weakness } from '$lib/passwordStrength';
	import PasswordInput from './PasswordInput.svelte';
	import RequiredMark from './RequiredMark.svelte';

	/**
	 * The field where somebody chooses a password, and how hard it is to guess. It advises only: the
	 * server decides, by the rules of `auth/passwordPolicy.ts`.
	 */
	let {
		value = $bindable(''),
		name,
		label,
		labelClass = 'text-sm font-medium',
		minLength,
		email = '',
		starred = false
	}: {
		value?: string;
		name: string;
		label: string;
		labelClass?: string;
		minLength: number;
		/** The account's address: a password built on it is easy to guess. */
		email?: string;
		/** In a form where other fields are optional. */
		starred?: boolean;
	} = $props();

	type Reading = { bars: 0 | 1 | 2 | 3; word: string; hint: string };

	const id = $props.id();
	const missing = $derived(minLength - [...value].length);
	let rated = $state<{ password: string; strength: Strength } | null>(null);
	let announced = $state('');

	const HINTS: Record<Weakness, () => string> = {
		personal: m.password_hint_personal,
		common: m.password_hint_common,
		keyboard: m.password_hint_keyboard,
		repeat: m.password_hint_repeat,
		sequence: m.password_hint_sequence,
		date: m.password_hint_date,
		words: m.password_hint_words
	};
	const LEVELS = {
		weak: { bars: 1, word: m.password_strength_weak },
		fair: { bars: 2, word: m.password_strength_fair },
		strong: { bars: 3, word: m.password_strength_strong }
	} as const;

	const reading = $derived.by((): Reading => {
		if (value === '') return { bars: 0, word: '', hint: m.password_hint_min({ min: minLength }) };
		if (missing > 0) {
			return {
				bars: 1,
				word: m.password_strength_too_short(),
				hint:
					missing === 1 ? m.password_hint_left_one() : m.password_hint_left_many({ count: missing })
			};
		}
		if (new TextEncoder().encode(value).length > MAX_BYTES) {
			return { bars: 1, word: m.password_strength_too_long(), hint: m.password_hint_max() };
		}
		// The last rating stays while the next one is worked out, so the bars never blink.
		if (!rated) return { bars: 0, word: '', hint: '' };
		const { bars, word } = LEVELS[rated.strength.level];
		return {
			bars,
			word: word(),
			hint: rated.strength.weakness ? HINTS[rated.strength.weakness]() : ''
		};
	});

	let estimator: Promise<typeof import('$lib/passwordStrength') | null> | undefined;
	function load() {
		// Offline, or refused by the network: no rating, and the field still works.
		return (estimator ??= import('$lib/passwordStrength').catch(() => {
			estimator = undefined;
			return null;
		}));
	}

	$effect(() => {
		const password = value;
		const words = [email, email.split('@')[0], 'budgetpilot'].filter(Boolean);
		if (missing > 0) {
			rated = null;
			return;
		}
		let stale = false;
		const timer = setTimeout(async () => {
			const loaded = await load();
			if (stale) return;
			rated = loaded && { password, strength: loaded.rateStrength(password, words) };
		}, RATE_AFTER_MS);
		return () => {
			stale = true;
			clearTimeout(timer);
		};
	});

	$effect(() => {
		const text = value === '' ? '' : [reading.word, reading.hint].filter(Boolean).join('. ');
		const timer = setTimeout(() => (announced = text), ANNOUNCE_AFTER_MS);
		return () => clearTimeout(timer);
	});

	const FILL = ['', 'bg-rose-500', 'bg-amber-500', 'bg-emerald-500'];
	const WORD = ['', 'text-rose-600', 'text-amber-700', 'text-emerald-700'];
</script>

<div class="grid gap-2">
	<label for={id} class={labelClass}>
		{label}{#if starred}&nbsp;<RequiredMark />{/if}
	</label>
	<PasswordInput
		{id}
		{name}
		required
		minlength={minLength}
		autocomplete="new-password"
		aria-describedby="{id}-hint"
		onfocus={load}
		bind:value
	/>
	<div class="grid grid-cols-3 gap-1.5" data-strength={reading.bars} aria-hidden="true">
		{#each [1, 2, 3] as bar (bar)}
			<span class="h-1.5 overflow-hidden rounded-full bg-zinc-200">
				<span
					class={[
						'block h-full origin-left rounded-full transition-[scale,background-color] duration-[180ms] ease-out',
						reading.bars >= bar ? FILL[reading.bars] : 'scale-x-0'
					]}
				></span>
			</span>
		{/each}
	</div>
	<p id="{id}-hint" class="flex min-h-5 justify-between gap-3 text-sm font-normal text-zinc-500">
		<span>{reading.hint}</span>
		<span class={['font-semibold whitespace-nowrap', WORD[reading.bars]]}>{reading.word}</span>
	</p>
	<span class="sr-only" role="status">{announced}</span>
</div>
