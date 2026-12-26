<script lang="ts">
	import Icon from './Icon.svelte';
	import IconButton from './IconButton.svelte';
	import Tooltip from './Tooltip.svelte';

	// The one info icon: an explanation longer than a line sits behind it instead of on the page.
	// `label` names the button, `text` is the explanation, opened by hover, focus or a tap.
	let { label, text }: { label: string; text: string } = $props();
</script>

<Tooltip label={text} sentence>
	<IconButton {label}><Icon name="info" /></IconButton>
</Tooltip>
