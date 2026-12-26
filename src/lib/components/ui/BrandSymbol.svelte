<script lang="ts">
	import { asset } from '$app/paths';
</script>

<!-- The brand file follows the theme (#1462): `-light` on a light ground, `-dark` on a dark one. -->
<img
	src={asset('brand/symbol-light.svg')}
	alt=""
	width="23"
	height="26"
	class="h-[1.625rem] w-auto shrink-0 dark:hidden"
/><img
	src={asset('brand/symbol-dark.svg')}
	alt=""
	width="23"
	height="26"
	class="hidden h-[1.625rem] w-auto shrink-0 dark:block"
/>
