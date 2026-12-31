<script lang="ts">
	import type { Denomination } from '$lib/domain/money';
	import type { Gain } from '$lib/domain/positions';
	import { labelledValue } from '$lib/domain/typography';
	import { formatChange } from '$lib/money/display';
	import * as m from '$lib/paraglide/messages';

	/** « +1 058,50 € (+11,1 %) » (#1460), named for a screen reader: its sign and color say the rest. */
	let { gain, denomination }: { gain: Gain; denomination: Denomination } = $props();
</script>

<span
	class="whitespace-nowrap tabular-nums {gain.cents > 0
		? 'text-emerald-600'
		: gain.cents < 0
			? 'text-rose-600'
			: 'text-zinc-500'}"
>
	<span class="sr-only">{labelledValue(m.positions_gain(), '')}</span>
	{formatChange(gain.cents, gain.paidCents, denomination)}
</span>
