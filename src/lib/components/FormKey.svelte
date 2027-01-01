<script lang="ts">
	/**
	 * What makes a form sent again after a lost answer stored once (#1750): a new key each time the form
	 * opens, the same until it closes. The server side is `addOnceFromForm`.
	 */
	const key = crypto.randomUUID();
</script>

<input type="hidden" name="formKey" value={key} />
