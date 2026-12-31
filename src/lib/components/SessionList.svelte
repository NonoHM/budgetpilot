<script lang="ts">
	import Button from '$lib/components/Button.svelte';
	import Icon from '$lib/components/ui/Icon.svelte';
	import { formatMoment } from '$lib/domain/dateFormat';
	import { deviceKind } from '$lib/domain/sessionDevice';
	import { sessionDeviceLabel } from '$lib/i18n/sessionDeviceLabel';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';
	import type { Session } from './EndSessionDialog.svelte';

	/**
	 * Open sessions, one row each (#1640), in the settings and on the page of all of them (#1911).
	 * `EndSessionDialog` beside it does what a row asks.
	 */
	let { sessions, onEnd }: { sessions: Session[]; onEnd: (session: Session) => void } = $props();

	const sameDevice = (device: string) =>
		sessions.filter((session) => sessionDeviceLabel(session) === device).length > 1;
</script>

<ul class="divide-y divide-zinc-100">
	{#each sessions as session, index (session.id)}
		{@const device = sessionDeviceLabel(session)}
		<li class="flex items-center gap-3 px-4 py-3">
			<Icon name={deviceKind(session.os)} class="h-5 w-5 shrink-0 text-zinc-500" />
			<div class="min-w-0 flex-1">
				<p class="text-sm font-medium text-zinc-900" data-session-device>{device}</p>
				<!-- On a phone, only where the device alone does not tell two rows apart; the dialog always
				     gives it. -->
				<p
					id="session-signed-in-{index}"
					class="mt-0.5 text-xs text-zinc-500 tabular-nums {sameDevice(device)
						? ''
						: 'hidden sm:block'}"
					data-session-signed-in
				>
					{m.settings_session_signed_in({ at: formatMoment(session.createdAt, getLocale()) })}
				</p>
				{#if session.isCurrent}
					<p class="mt-0.5 text-xs font-medium text-zinc-900">{m.settings_this_session()}</p>
				{:else}
					<!-- « Active on », never « last used »: a use is recorded at most once an hour. -->
					<p class="mt-0.5 text-xs text-zinc-500 tabular-nums">
						{m.settings_session_active_on({
							day: formatMoment(session.lastSeenAt, getLocale(), 'day')
						})}
					</p>
				{/if}
			</div>
			{#if !session.isCurrent}
				<Button
					type="button"
					variant="secondary"
					size="sm"
					class="min-h-11 shrink-0 lg:min-h-0"
					aria-label={m.settings_end_session_aria({ device })}
					aria-describedby="session-signed-in-{index}"
					data-session-id={session.id}
					onclick={() => onEnd(session)}
				>
					{m.settings_revoke_session()}
				</Button>
			{/if}
		</li>
	{/each}
</ul>
