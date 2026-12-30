<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		pageAfterResize,
		parseRowsPerPage,
		PAGE_SIZES,
		rowsPerPageCookie
	} from '$lib/domain/rowsPerPage';
	import * as m from '$lib/paraglide/messages';
	import Select from './Select.svelte';

	/** How many rows a page holds, kept by this browser for every long table (`rowsPerPage.ts`). */
	let {
		page,
		size,
		hrefOf
	}: { page: number; size: number; hrefOf: (page: number) => `/${string}` } = $props();

	function change(raw: string): void {
		const next = parseRowsPerPage(raw);
		document.cookie = rowsPerPageCookie(next, location.protocol === 'https:');
		// The address may not change (page 1), and the server reads the size from the cookie.
		void goto(resolve(hrefOf(pageAfterResize(page, size, next)) as '/'), {
			reset: false,
			refreshAll: true
		});
	}
</script>

<div class="w-36">
	<Select
		ariaLabel={m.table_rows_per_page_aria({ count: size })}
		options={PAGE_SIZES.map((count) => ({
			value: String(count),
			label: m.table_rows_per_page({ count })
		}))}
		value={String(size)}
		onValueChange={change}
	/>
</div>
