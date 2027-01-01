import type { Permission } from '$lib/domain/permissions';

/**
 * WHO MAY DO WHAT, in one table (#2010): each page, form action and endpoint, and what it needs.
 * `handleAccess` reads it first, and what has no line is refused to everybody.
 * `table.spec.ts` compares it with the code, so a route or an action added without one fails there.
 *
 * A line names what an action is for, as the scopes of the API do: a rule creates the
 * tag it names and sets the nature it gives, with no permission more.
 *
 * The API is not here: `api/contract.ts` is its own table, read by `api/gate.ts`.
 */

/** A list needs every permission in it. `member` is anyone signed in, for what is theirs alone. */
export type Access = 'anyone' | 'member' | readonly [Permission, ...Permission[]];

export interface PageAccess {
	/** To open it. An action needs this too: its form is on the page, which is drawn again after it. */
	view: Access;
	actions?: Readonly<Record<string, Access>>;
}
export type EndpointAccess = Readonly<Partial<Record<'GET' | 'POST' | 'PUT', Access>>>;

const READ = ['space:read'] as const;
const ADMINISTRATOR = ['administrator'] as const;
const WRITE_TAGS = ['transactions:write', 'tags:write'] as const;
const APPLY_RULES = ['rules:write', 'transactions:write'] as const;
// The form can link the account its transactions are filed under.
const LINK_NET_WORTH = ['accounts:write', 'net-worth:write'] as const;
const IMPORT = ['imports:write', 'transactions:write'] as const;
const PAIR_TRANSFERS = {
	linkTransferPairs: ['transaction-details:write'],
	unlinkTransferPair: ['transaction-details:write']
} as const;
const END_SESSIONS = { revokeOtherSessions: 'member', revokeSession: 'member' } as const;

export const ACCESS: Readonly<Record<string, PageAccess | EndpointAccess>> = {
	// Signing in, and out
	'/login': { view: 'anyone', actions: { default: 'anyone' } },
	'/login/verify-totp': { view: 'anyone', actions: { default: 'anyone' } },
	// The second page takes the link sent by mail, which names the account.
	'/forgot-password': { view: 'anyone', actions: { default: 'anyone' } },
	'/reset-password': { view: 'anyone', actions: { check: 'anyone', reset: 'anyone' } },
	// The page judges by itself: an invitation, the first account or an administrator opens it.
	'/register': { view: 'anyone', actions: { default: 'anyone' } },
	// Signed out by expiry, « Log out » still has the browser's notifications to stop (#1734).
	'/logout': { POST: 'anyone' },
	// For an operator who has no account yet: a redirect would send them to /login, the screen the
	// misconfiguration has them stuck on. It carries the origin of the page and fixed instructions.
	'/setup/origin-mismatch': { view: 'anyone' },
	'/force-password-change': { view: 'member', actions: { default: 'member' } },
	'/two-factor-setup': { view: 'member', actions: { default: 'member' } },

	// The instance
	'/admin': {
		view: ['members:read'],
		actions: {
			setRole: ADMINISTRATOR,
			deleteUser: ['members:delete'],
			resetPassword: ADMINISTRATOR,
			suspendUser: ADMINISTRATOR,
			reactivateUser: ADMINISTRATOR,
			endSessions: ADMINISTRATOR
		}
	},
	'/admin/invitations': {
		view: ['members:read', 'members:invite'],
		actions: { createInvitation: ['members:invite'], revokeInvitation: ['members:invite'] }
	},
	// The settings of sign-in, of the API and of the AI are on the same page and in the same action.
	'/admin/settings/[[category=adminSettings]]': {
		view: ADMINISTRATOR,
		actions: {
			haltInference: ADMINISTRATOR,
			liftInferenceHalt: ADMINISTRATOR,
			saveSecuritySetting: ADMINISTRATOR,
			saveInstanceSetting: ADMINISTRATOR,
			sendTestMail: ADMINISTRATOR
		}
	},
	'/admin/pdf': {
		view: ['settings:read'],
		actions: { save: ['settings:write'], reset: ['settings:write'] }
	},

	// One's own account. The page also counts what is in the space, for its links.
	'/settings': {
		view: 'member',
		actions: {
			setExpenseColor: 'member',
			setGainColor: 'member',
			setPrimaryLook: 'member',
			setTheme: 'member',
			setBaseCurrency: ['base-currency:write'],
			saveProfile: 'member',
			changePassword: 'member',
			changeEmail: 'member',
			confirmEmail: 'member',
			resendEmailCode: 'member',
			cancelEmail: 'member',
			deleteAccount: 'member',
			restoreData: ['backup:restore'],
			returnReceipt: ['backup:restore'],
			startTotpSetup: 'member',
			confirmTotpSetup: 'member',
			replaceTotp: 'member',
			disableTotp: 'member',
			...END_SESSIONS
		}
	},
	'/settings/sessions': { view: 'member', actions: END_SESSIONS },
	'/settings/security-activity': { view: 'member' },
	'/settings/pdf': { view: 'member', actions: { save: 'member', reset: 'member' } },
	'/settings/api': {
		view: 'member',
		actions: { createAccessToken: 'member', revokeAccessToken: 'member' }
	},
	// What the member's own tokens asked to delete.
	'/settings/api/deletions': { view: 'member', actions: { keep: 'member' } },
	'/settings/alerts': {
		view: 'member',
		actions: {
			save: ['alerts:write'],
			pushOn: 'member',
			pushTest: 'member',
			pushDetails: 'member',
			pushOff: 'member',
			deviceOn: 'member',
			deviceOff: 'member',
			mailCode: 'member',
			mailOn: 'member',
			mailCancel: 'member',
			mailTest: 'member',
			mailOff: 'member'
		}
	},

	// A space
	'/': {
		view: READ,
		actions: { saveLayout: 'member', createTransaction: ['transactions:write'] }
	},
	'/alerts': { view: READ, actions: { seen: ['alerts:write'] } },
	'/search': { GET: READ },
	'/search/transactions': { GET: READ },
	// The question reads the accounts and changes nothing; the choice to use it is the member's own.
	'/assistant': { POST: READ, PUT: 'member' },
	'/reports': { view: READ },
	'/transactions': {
		view: READ,
		actions: {
			createTransaction: ['transactions:write'],
			bulkTag: WRITE_TAGS,
			tagSelected: WRITE_TAGS,
			undoBulkTag: WRITE_TAGS,
			saveTags: WRITE_TAGS,
			fileSelected: ['transactions:write'],
			undoFiling: ['transactions:write'],
			saveSplits: ['transaction-details:write'],
			saveManualCategory: ['transactions:write'],
			saveManualNature: ['transaction-details:write'],
			saveNote: ['transactions:write'],
			acceptSuggestion: ['transactions:write', 'transaction-details:write'],
			acceptAllProposals: ['transactions:write', 'transaction-details:write'],
			undoAcceptedProposals: ['transactions:write', 'transaction-details:write'],
			deleteTransaction: ['transactions:delete'],
			createRuleFromCorrection: ['rules:write'],
			createRule: APPLY_RULES,
			applyRuleToPast: APPLY_RULES,
			attachReceipt: ['receipts:write'],
			linkReceipts: ['receipts:write'],
			unlinkReceipt: ['receipts:write'],
			deleteReceipt: ['receipts:delete'],
			...PAIR_TRANSFERS
		}
	},
	'/transactions/new': { view: READ },
	'/transactions/transfers': { view: READ, actions: PAIR_TRANSFERS },
	'/transactions/transfer-pairs': { GET: READ },
	'/transactions/selection': { GET: READ },
	'/transactions/export': { GET: READ },
	'/transactions/export/count': { GET: READ },
	'/settings/export': { GET: READ },
	'/receipts': {
		view: READ,
		actions: {
			keep: ['receipts:write'],
			// Only reads: posted because what a member types has no place in an address.
			propose: READ,
			delete: ['receipts:delete']
		}
	},
	'/receipts/[id]': { GET: READ },
	'/categories': {
		view: READ,
		actions: {
			createCategory: ['categories:write'],
			renameCategory: ['categories:write'],
			adoptDefaultNames: ['categories:write'],
			dismissRenamePrompt: ['categories:write'],
			updateNature: ['categories:write'],
			restoreDefaults: ['categories:write'],
			deleteCategory: ['categories:delete']
		}
	},
	'/settings/tags': {
		view: READ,
		actions: { editTag: ['tags:write'], deleteTag: ['tags:delete'] }
	},
	'/rules': {
		view: READ,
		actions: {
			create: ['rules:write'],
			update: ['rules:write'],
			toggle: ['rules:write'],
			delete: ['rules:delete'],
			restoreDefaults: ['rules:write'],
			dismissSuggestion: ['rules:write'],
			acceptSuggestion: APPLY_RULES,
			applyRuleToPast: APPLY_RULES,
			apply: APPLY_RULES
		}
	},
	'/budgets': {
		view: READ,
		actions: {
			create: ['budgets:write'],
			update: ['budgets:write'],
			fill: ['budgets:write'],
			delete: ['budgets:delete']
		}
	},
	'/upcoming-bills': {
		view: READ,
		actions: {
			markPaid: ['recurring:write'],
			ignoreOccurrence: ['recurring:write'],
			excludeStream: ['recurring:write'],
			createSchedule: ['recurring:write'],
			answerYearly: ['recurring:write'],
			undoAction: ['recurring:write'],
			deleteSchedule: ['recurring:delete']
		}
	},
	'/net-worth': {
		view: READ,
		actions: {
			create: LINK_NET_WORTH,
			update: LINK_NET_WORTH,
			delete: ['net-worth:delete'],
			createSavingsGoal: ['goals:write'],
			updateSavingsGoal: ['goals:write'],
			dismissSavingsGoalReachedBanner: ['goals:write'],
			deleteSavingsGoal: ['goals:delete']
		}
	},
	'/net-worth/[accountId]': {
		view: READ,
		actions: {
			update: LINK_NET_WORTH,
			savePosition: ['net-worth:write'],
			updatePrices: ['net-worth:write'],
			removePosition: ['net-worth:delete']
		}
	},
	'/net-worth/[accountId]/exchange': { GET: READ },
	// Asks a source outside the server, for a position being typed.
	'/net-worth/[accountId]/price': { POST: ['net-worth:write'] },
	'/net-worth/loan-payment': { GET: READ },
	'/settings/accounts': {
		view: READ,
		actions: {
			renameAccount: ['accounts:write'],
			archiveAccount: ['accounts:write'],
			linkAccountNetWorth: LINK_NET_WORTH
		}
	},
	'/settings/accounts/[accountId]': {
		view: READ,
		actions: {
			compare: ['statement-balances:write'],
			// The difference becomes a transaction, or the one added before is removed.
			adjust: ['statement-balances:write', 'transactions:write', 'transactions:delete'],
			clear: ['statement-balances:write']
		}
	},
	'/settings/exchange-rates': {
		view: READ,
		actions: {
			setRate: ['exchange-rates:write'],
			removeRate: ['exchange-rates:delete'],
			restoreRate: ['exchange-rates:write']
		}
	},
	'/settings/exchange-rates/typed': {
		view: READ,
		actions: { removeRate: ['exchange-rates:delete'], restoreRate: ['exchange-rates:write'] }
	},
	'/import': { view: READ, actions: { default: IMPORT } },
	// Correcting an import replaces its rows, so this one deletes too. To split before a role can
	// write without deleting: the form says which of the two it is, and the table cannot.
	'/import/columns': { view: READ, actions: { default: IMPORT } },
	'/import/accounts': { POST: ['imports:write', 'accounts:write'] },
	'/imports': {
		view: READ,
		actions: {
			cancel: ['imports:write', 'transactions:delete'],
			bringBackDeleted: ['imports:write', 'transactions:write']
		}
	},
	'/imports/[batchId]/columns': { view: READ },
	'/settings/remembered-accounts': {
		view: READ,
		actions: { forgetRememberedAccount: ['imports:write'] }
	},
	'/settings/remembered-columns': {
		view: READ,
		actions: { deleteColumnMapping: ['imports:write'] }
	},
	'/imports/bank-connections': {
		view: READ,
		actions: {
			start: ['bank-connections:write'],
			renew: ['bank-connections:write'],
			sync: ['bank-connections:write', 'transactions:write'],
			delete: ['bank-connections:write'],
			linkAccount: ['bank-connections:write', 'accounts:write', 'net-worth:write']
		}
	},
	// Where the bank sends the browser back: it stores the connection.
	'/imports/bank-connections/callback': { GET: ['bank-connections:write'] }
};

/** Whether a visitor with no session is let in rather than sent to sign in. */
export const isOpenRoute = (routeId: string): boolean =>
	Object.hasOwn(ACCESS, routeId) && Object.values(ACCESS[routeId]).includes('anyone');
