<script lang="ts">
	import Icon from './Icon.svelte';
	import IconButton from './IconButton.svelte';
	import Tooltip from './Tooltip.svelte';

	// The one info icon: an explanation longer than a line sits behind it instead of on the page,
	// opened by hover, focus or a tap. The text is the button's name too, so it is read whole.
	let { text }: { text: string } = $props();
</script>

<Tooltip label={text} sentence>
	<IconButton label={text}><Icon name="info" /></IconButton>
</Tooltip>
