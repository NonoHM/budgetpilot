<script lang="ts" module>
	import type { listLiveSessions } from '$lib/server/auth';

	export type Session = Awaited<ReturnType<typeof listLiveSessions>>[number];
	/** What is about to end: one session, or every one but this. */
	export type EndedSession = Session | 'others' | null;
</script>

<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import AccessConfirmDialog from '$lib/components/AccessConfirmDialog.svelte';
	import { formatMoment } from '$lib/domain/dateFormat';
	import { sessionDeviceLabel } from '$lib/i18n/sessionDeviceLabel';
	import { actionHere } from '$lib/navigation/listAddress';
	import * as m from '$lib/paraglide/messages';
	import { getLocale } from '$lib/paraglide/runtime';

	/**
	 * Ends one session or all the others, one factor first (#253): the same dialog and the same proof
	 * wherever sessions are listed. The page posts to its own `sessionActions`. It stays outside the
	 * list, which has no row left once the session it names has ended elsewhere.
	 */
	let {
		ending = $bindable(),
		here,
		access,
		accessTokens
	}: {
		ending: EndedSession;
		/** The address the actions come back to. */
		here: { search: string };
		access: ComponentProps<typeof AccessConfirmDialog>['access'];
		/** How many access tokens the account has, which one of the two actions ends. */
		accessTokens: number;
	} = $props();

	const one = $derived(ending === 'others' ? null : ending);
</script>

<AccessConfirmDialog
	open={ending !== null}
	action={actionHere(here, one ? 'revokeSession' : 'revokeOtherSessions')}
	errorKey="sessionsError"
	title={one
		? m.settings_revoke_session_confirm_title()
		: m.settings_logout_other_sessions_confirm_title()}
	description={one
		? `${sessionDeviceLabel(one)}\n${m.settings_session_signed_in({ at: formatMoment(one.createdAt, getLocale()) })}${accessTokens > 0 ? `\n${m.settings_access_tokens_kept_notice()}` : ''}`
		: accessTokens > 0
			? m.settings_access_tokens_revoked_notice()
			: undefined}
	confirmLabel={one ? m.settings_revoke_session() : m.settings_logout_others()}
	tone="danger"
	{access}
	fields={one ? { sessionId: one.id } : {}}
	onClose={() => (ending = null)}
/>
