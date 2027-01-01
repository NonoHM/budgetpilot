<script lang="ts">
	import * as m from '$lib/paraglide/messages';
	import Icon from '$lib/components/ui/Icon.svelte';
	import { formatMoment } from '$lib/domain/dateFormat';
	import { networkText } from '$lib/domain/networkText';
	import { getLocale } from '$lib/paraglide/runtime';
	import { sessionDeviceLabel } from '$lib/i18n/sessionDeviceLabel';
	import { transitionHover } from '$lib/styles';
	import type { SecurityActivityRow } from '$lib/server/auth/securityEvents';

	/**
	 * The member's security activity (#1192), one line per event. A line whose origin is known opens in
	 * place on its device and network (#1642): a native `<details>`, so the keyboard and the
	 * announced state come with it. One with nothing to add does not open.
	 */
	let { rows }: { rows: SecurityActivityRow[] } = $props();

	// #1192: one sentence per kind; a run of failed sign-ins says how many it stands for.
	function activityLabel(row: SecurityActivityRow): string {
		switch (row.kind) {
			case 'sign_in':
				return m.settings_activity_sign_in();
			case 'sign_in_failed':
				return row.count > 1
					? m.settings_activity_sign_in_failed_many({ count: row.count })
					: m.settings_activity_sign_in_failed_one();
			case 'second_factor_failed':
				return row.count > 1
					? m.settings_activity_second_factor_failed_many({ count: row.count })
					: m.settings_activity_second_factor_failed_one();
			case 'recovery_code_used':
				return m.settings_activity_recovery_code_used();
			case 'two_factor_enabled':
				return m.settings_activity_two_factor_enabled();
			case 'two_factor_replaced':
				return m.settings_activity_two_factor_replaced();
			case 'two_factor_disabled':
				return m.settings_activity_two_factor_disabled();
			case 'password_changed':
				return m.settings_activity_password_changed();
			case 'email_changed':
				return m.settings_activity_email_changed();
			case 'password_reset_by_admin':
				return m.settings_activity_password_reset_by_admin();
			case 'suspended_by_admin':
				return m.settings_activity_suspended_by_admin();
			case 'reactivated_by_admin':
				return m.settings_activity_reactivated_by_admin();
			case 'sessions_ended_by_admin':
				return m.settings_activity_sessions_ended_by_admin();
			case 'password_reset_on_server':
				return m.settings_activity_password_reset_on_server();
			case 'password_reset_by_mail':
				return m.settings_activity_password_reset_by_mail();
			case 'two_factor_reset_on_server':
				return m.settings_activity_two_factor_reset_on_server();
			case 'session_ended':
				return m.settings_activity_session_ended();
			case 'other_sessions_ended':
				return m.settings_activity_other_sessions_ended();
			case 'access_token_created':
				return m.settings_activity_access_token_created();
			case 'access_token_revoked':
				return m.settings_activity_access_token_revoked();
			case 'alert_push_enabled':
				return m.settings_activity_alert_push_enabled();
			case 'alert_address_erased':
				return m.settings_activity_alert_address_erased();
			case 'api_write':
				return row.count > 1
					? m.settings_activity_api_write_many({ count: row.count })
					: m.settings_activity_api_write_one();
			case 'api_delete':
				return row.count > 1
					? m.settings_activity_api_delete_many({ count: row.count })
					: m.settings_activity_api_delete_one();
		}
	}
</script>

{#snippet line(row: SecurityActivityRow)}
	{@const failed = row.kind === 'sign_in_failed' || row.kind === 'second_factor_failed'}
	<span
		class="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
	>
		<span class="flex items-center gap-2 font-medium text-zinc-900">
			<span
				class="h-1.5 w-1.5 shrink-0 rounded-full"
				class:bg-rose-500={failed}
				class:bg-zinc-300={!failed}
				aria-hidden="true"
			></span>
			{activityLabel(row)}
		</span>
		<time
			class="pl-3.5 text-xs text-zinc-500 tabular-nums sm:pl-0"
			datetime={new Date(row.occurredAt).toISOString()}
		>
			{formatMoment(row.occurredAt, getLocale())}
		</time>
	</span>
{/snippet}

<ul class="divide-y divide-zinc-100 text-sm">
	{#each rows as row (row.id)}
		<li>
			{#if row.origin}
				<details class="group/event">
					<summary
						class="flex min-h-11 cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none focus-visible:ring-inset [&::-webkit-details-marker]:hidden {transitionHover}"
					>
						{@render line(row)}
						<Icon
							name="chevron-right"
							class="h-4 w-4 shrink-0 text-zinc-500 transition-transform group-open/event:rotate-90"
						/>
					</summary>
					<div class="px-4 pt-1 pb-4 pl-7.5 text-xs">
						<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
							<dt class="text-zinc-500">{m.settings_activity_device()}</dt>
							<dd class="text-zinc-900">{sessionDeviceLabel(row.origin)}</dd>
							{#if row.origin.network}
								<dt class="text-zinc-500">{m.settings_activity_address()}</dt>
								<dd class="break-all text-zinc-900 tabular-nums">
									{networkText(row.origin.network)}
								</dd>
							{/if}
						</dl>
						{#if row.originVaries}
							<p class="mt-2 text-zinc-500">{m.settings_activity_origin_varies()}</p>
						{/if}
					</div>
				</details>
			{:else}
				<!-- The chevron's width stays empty, so every time ends on the same edge. -->
				<div class="flex min-h-11 items-center gap-3 py-3 pr-11 pl-4">{@render line(row)}</div>
			{/if}
		</li>
	{/each}
</ul>
