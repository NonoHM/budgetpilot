<script lang="ts">
	/**
	 * What makes a form sent again after a lost answer stored once (#1750): a new key each time the form
	 * opens, the same until it closes. The server side is `addOnceFromForm`.
	 */
	// Not `randomUUID`: browsers have none over plain HTTP on a local network (#2014).
	const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
		byte.toString(16).padStart(2, '0')
	).join('');
</script>

<input type="hidden" name="formKey" value={key} />
