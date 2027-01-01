import {
	DEFAULT_LOG_LEVEL,
	DEFAULT_LOG_SEAL,
	DEFAULT_LOG_SEAL_INTERVAL,
	DEFAULT_SECURITY_LOG,
	LOG_LEVELS,
	LOG_SEAL_VALUES,
	MAX_LOG_SEAL_INTERVAL,
	MIN_LOG_SEAL_INTERVAL,
	SECURITY_LOG_VALUES
} from '../logging/settings.ts';

/**
 * THE SETTINGS REGISTRY (R14 of the 1.3 plan, ruled on #841): every environment variable an operator
 * may set, declared once, with what the documentation and the boot checks need to know about it.
 *
 * **Why one table.** Before it, a setting was spelled three times (the code reading it,
 * `.env.example` and `docs/configuration.md`), and the census on 2026-10-07 found the three had
 * drifted: 22 names read under `src/` were missing from the configuration page, and six numbers
 * still accepted `0x10` or clamped silently (#754). Now:
 * - the reference page `docs/configuration-reference.md` is GENERATED from this table
 *   (`settingsReference.spec.ts` fails when the committed page differs);
 * - `settingsDrift.spec.ts` fails when production code reads a name this table does not declare,
 *   when an entry nothing reads, or when `.env.example` carries a key that is not here;
 * - every `integer` entry is read through `readIntegerSetting`, which refuses rather than clamps.
 *
 * **What it is not.** It is not a loader: it holds no value and reads no environment. Each reader
 * still lives beside the code that uses the value, and asks this table for its bounds. A leaf
 * module on purpose, importing nothing but the logger's domains, so the five bound modules can
 * import their numbers from here without a cycle and without pulling Prisma into anything that only
 * wants a default.
 *
 * **Adding a setting.** A new name starts with `BP_` (R13: an environment variable in another
 * tool's reserved prefix is an input to that tool); `settings.spec.ts` enforces it against the
 * names that existed before R13. A number gets a default, a floor and a hard ceiling, and the
 * ceiling sentence says what raising it past the ceiling would cost.
 */

/** Who must read about it: `essential` names are set on every install, `advanced` rarely. */
export type SettingTier = 'essential' | 'common' | 'advanced';

/** The heading the reference page files the setting under, in this order. */
export const SETTING_GROUPS = [
	'Instance',
	'Secrets',
	'Accounts and sessions',
	'Database',
	'Reverse proxy',
	'Mail',
	'Uploads and imports',
	'Bank sync',
	'AI connection',
	'Logging',
	'Server process'
] as const;
export type SettingGroup = (typeof SETTING_GROUPS)[number];

/**
 * Who reads the variable. Only `app` entries must be found in this repository's code by the drift
 * test; the others are read by SvelteKit's Node adapter, by Docker Compose, or by the image.
 */
export type SettingReader = 'app' | 'adapter-node' | 'compose';

type SettingBase = {
	tier: SettingTier;
	group: SettingGroup;
	readBy: SettingReader;
	/** One sentence for the reference page: what it changes, in the operator's words. */
	summary: string;
	/** The page that explains it, relative to `docs/`. */
	page: string;
	/** A secret is never logged, never echoed in a refusal, and never shown with its value. */
	secret?: true;
};

export type IntegerSetting = SettingBase & {
	kind: 'integer';
	default: number;
	/** The smallest value accepted. Below it the app refuses to start. */
	min: number;
	/** The hard ceiling. Above it the app refuses to start rather than clamping (AGENTS.md). */
	max: number;
	/** What one unit is, in the plural: `days`, `milliseconds`, `columns`. */
	unit: string;
	/** Why the ceiling is where it is, quoted in the refusal. */
	ceiling: string;
};

export type ChoiceSetting = SettingBase & {
	kind: 'choice';
	values: readonly string[];
	default: string;
	/**
	 * What a value outside `values` does today. `refused` is the target for every choice; the others
	 * describe current behaviour truthfully, so the reference page never claims a refusal that does
	 * not happen.
	 */
	otherwise: 'refused' | `treated as ${string}`;
};

export type TextSetting = SettingBase & {
	kind: 'text';
	/** What a valid value looks like, for the reference page. */
	format: string;
	/** The default, as an operator would write it, or a sentence when it is not a literal. */
	default?: string;
};

export type Setting = IntegerSetting | ChoiceSetting | TextSetting;

export const SETTINGS = {
	// ── Instance ────────────────────────────────────────────────────────────────────────────────
	ORIGIN: {
		kind: 'text',
		tier: 'essential',
		group: 'Instance',
		readBy: 'app',
		format: 'the exact URL typed in the browser, without a trailing slash',
		default: 'http://localhost:<APP_PORT> under Docker Compose',
		summary:
			'The address people use to reach the app. Invitation links are built on it, and form submissions from any other origin are refused.',
		page: 'configuration.md#origin-has-to-be-exact'
	},
	PUBLIC_INSTANCE: {
		kind: 'choice',
		tier: 'essential',
		group: 'Instance',
		readBy: 'app',
		values: ['true', 'false'],
		default: 'true',
		otherwise: 'treated as true',
		summary:
			'Whether session cookies are sent only over HTTPS. Set false only for a local network served over plain http. An ORIGIN on http://localhost needs no change.',
		page: 'configuration.md#public_instance-and-the-session-cookie'
	},
	REGISTRATION_MODE: {
		kind: 'choice',
		tier: 'common',
		group: 'Instance',
		readBy: 'app',
		values: ['admin_only', 'open'],
		default: 'admin_only',
		otherwise: 'treated as admin_only',
		summary:
			'Who may create an account: only an administrator through an invitation, or anyone who reaches the sign-up page.',
		page: 'configuration.md#who-can-create-an-account'
	},
	BP_DEFAULT_CURRENCY: {
		kind: 'text',
		tier: 'common',
		group: 'Instance',
		readBy: 'app',
		format: 'a three-letter ISO 4217 code, in capitals; any other value stops the start',
		default: 'EUR',
		summary:
			'The currency a new member counts in. Each member changes it in their own settings, and an existing member keeps theirs.',
		page: 'configuration.md#currency-of-a-new-member'
	},
	BP_ADMIN_SETTINGS: {
		kind: 'choice',
		tier: 'advanced',
		group: 'Instance',
		readBy: 'app',
		values: ['on', 'off'],
		default: 'on',
		otherwise: 'refused',
		summary:
			'Whether an administrator may change settings from the admin page. off keeps every setting in this file, and leaves aside what was changed on the page.',
		page: 'configuration.md#settings-on-the-admin-page'
	},
	APP_PORT: {
		kind: 'text',
		tier: 'common',
		group: 'Instance',
		readBy: 'compose',
		format: 'a TCP port number',
		default: '3000',
		summary: 'The port Docker Compose publishes the app on, on the host.',
		page: 'configuration.md'
	},

	// ── Secrets ─────────────────────────────────────────────────────────────────────────────────
	TOTP_ENCRYPTION_KEY: {
		kind: 'text',
		tier: 'essential',
		group: 'Secrets',
		readBy: 'app',
		secret: true,
		format: '64 hexadecimal characters (`openssl rand -hex 32`)',
		summary:
			'Encrypts every two-factor secret at rest. Changing it locks every user with two-factor out.',
		page: 'configuration.md#the-three-secrets'
	},
	TOTP_ENCRYPTION_KEY_FILE: {
		kind: 'text',
		tier: 'advanced',
		group: 'Secrets',
		readBy: 'app',
		secret: true,
		format: 'the path of a file holding the value; set this or TOTP_ENCRYPTION_KEY, never both',
		summary: 'TOTP_ENCRYPTION_KEY read from a file, such as a Compose or systemd secret.',
		page: 'configuration.md#secrets-in-files'
	},
	RATE_LIMIT_HASH_SECRET: {
		kind: 'text',
		tier: 'essential',
		group: 'Secrets',
		readBy: 'app',
		secret: true,
		format: '64 hexadecimal characters (`openssl rand -hex 32`)',
		summary:
			'Keys the hashes that stand in for addresses and account names in rate limits and logs.',
		page: 'configuration.md#the-three-secrets'
	},
	RATE_LIMIT_HASH_SECRET_FILE: {
		kind: 'text',
		tier: 'advanced',
		group: 'Secrets',
		readBy: 'app',
		secret: true,
		format: 'the path of a file holding the value; set this or RATE_LIMIT_HASH_SECRET, never both',
		summary: 'RATE_LIMIT_HASH_SECRET read from a file, such as a Compose or systemd secret.',
		page: 'configuration.md#secrets-in-files'
	},
	BOOTSTRAP_TOKEN: {
		kind: 'text',
		tier: 'essential',
		group: 'Secrets',
		readBy: 'app',
		secret: true,
		format: 'any string (`openssl rand -base64 32`)',
		summary:
			'Required to create the first administrator account. May be left blank once one exists.',
		page: 'configuration.md#the-three-secrets'
	},
	BOOTSTRAP_TOKEN_FILE: {
		kind: 'text',
		tier: 'advanced',
		group: 'Secrets',
		readBy: 'app',
		secret: true,
		format: 'the path of a file holding the value; set this or BOOTSTRAP_TOKEN, never both',
		summary: 'BOOTSTRAP_TOKEN read from a file, such as a Compose or systemd secret.',
		page: 'configuration.md#secrets-in-files'
	},
	BP_STRICT_SECRET_FILES: {
		kind: 'choice',
		tier: 'advanced',
		group: 'Secrets',
		readBy: 'app',
		values: ['off', 'on'],
		default: 'off',
		otherwise: 'refused',
		summary:
			'When on, the app refuses to start if a file holding a secret can be read or replaced by another account. When off, it only warns.',
		page: 'configuration.md#refusing-to-start-on-an-exposed-secret-file'
	},

	BP_EXCHANGE_RATES: {
		kind: 'choice',
		tier: 'common',
		group: 'Instance',
		readBy: 'app',
		values: ['ecb', 'off'],
		default: 'ecb',
		otherwise: 'refused',
		summary:
			'Where exchange rates come from. ecb fetches the European Central Bank reference rates once a currency other than EUR is in use; off makes no request, and members type their rates.',
		page: 'configuration.md#exchange-rates'
	},
	BP_SECURITY_PRICES: {
		kind: 'choice',
		tier: 'common',
		group: 'Instance',
		readBy: 'app',
		values: ['off', 'yahoo', 'eodhd'],
		default: 'off',
		otherwise: 'refused',
		summary:
			'Where the prices of investment positions come from, for the positions a member gives a code. off makes no request. yahoo asks Yahoo Finance, whose terms forbid automated reading without its agreement. eodhd asks EODHD with BP_EODHD_API_KEY.',
		page: 'configuration.md#prices-of-investments'
	},
	BP_EODHD_API_KEY: {
		kind: 'text',
		tier: 'common',
		group: 'Instance',
		readBy: 'app',
		secret: true,
		format: 'the API token of an EODHD account',
		summary: 'The key BP_SECURITY_PRICES=eodhd asks EODHD with.',
		page: 'configuration.md#prices-of-investments'
	},
	BP_EODHD_API_KEY_FILE: {
		kind: 'text',
		tier: 'advanced',
		group: 'Instance',
		readBy: 'app',
		secret: true,
		format: 'the path of a file holding the value; set this or BP_EODHD_API_KEY, never both',
		summary: 'BP_EODHD_API_KEY read from a file, such as a Compose or systemd secret.',
		page: 'configuration.md#secrets-in-files'
	},
	BP_CRYPTO_PRICES: {
		kind: 'choice',
		tier: 'common',
		group: 'Instance',
		readBy: 'app',
		values: ['off', 'coingecko'],
		default: 'off',
		otherwise: 'refused',
		summary:
			'Where the prices of cryptocurrencies come from, for the positions a member picks one for. off makes no request. coingecko asks CoinGecko twice a day.',
		page: 'configuration.md#prices-of-investments'
	},
	BP_COINGECKO_API_KEY: {
		kind: 'text',
		tier: 'advanced',
		group: 'Instance',
		readBy: 'app',
		secret: true,
		format: 'the Demo API key of a CoinGecko account',
		summary: 'An optional key for BP_CRYPTO_PRICES=coingecko: more requests a minute.',
		page: 'configuration.md#prices-of-investments'
	},
	BP_COINGECKO_API_KEY_FILE: {
		kind: 'text',
		tier: 'advanced',
		group: 'Instance',
		readBy: 'app',
		secret: true,
		format: 'the path of a file holding the value; set this or BP_COINGECKO_API_KEY, never both',
		summary: 'BP_COINGECKO_API_KEY read from a file, such as a Compose or systemd secret.',
		page: 'configuration.md#secrets-in-files'
	},
	BP_ALERT_PUSH_ORIGINS: {
		kind: 'text',
		tier: 'advanced',
		group: 'Instance',
		readBy: 'app',
		format:
			'comma-separated origins (scheme, host and optional port), or off; a value replaces the default',
		default: 'https://ntfy.sh',
		summary:
			'The only servers a member may have their alerts sent to. Nothing is sent until a member turns it on; off removes the choice.',
		page: 'configuration.md#alerts-sent-through-another-app'
	},
	BP_ALERT_BROWSER: {
		kind: 'choice',
		tier: 'common',
		group: 'Instance',
		readBy: 'app',
		values: ['on', 'off'],
		default: 'on',
		otherwise: 'refused',
		summary:
			'Whether members can receive their alerts as notifications of their browser. Nothing is sent until a member turns it on; off removes the choice.',
		page: 'configuration.md#alerts-in-the-browser'
	},
	BP_ALERT_BROWSER_ORIGINS: {
		kind: 'text',
		tier: 'advanced',
		group: 'Instance',
		readBy: 'app',
		format:
			'comma-separated origins (scheme, host and optional port), *. at the start of a host for every name under it; a value replaces the default',
		default:
			'https://fcm.googleapis.com,https://updates.push.services.mozilla.com,https://*.push.apple.com,https://*.notify.windows.com',
		summary:
			"The browsers' own push services, the only servers a browser notification is sent to: Google, Mozilla, Apple and Microsoft.",
		page: 'configuration.md#alerts-in-the-browser'
	},
	BP_ALERT_MAIL: {
		kind: 'choice',
		tier: 'common',
		group: 'Instance',
		readBy: 'app',
		values: ['on', 'off'],
		default: 'on',
		otherwise: 'refused',
		summary:
			'Whether members can receive their alerts by email, once a mail server is set. off stops every alert by email; their address is kept.',
		page: 'configuration.md#alerts-by-email'
	},
	BP_ALERT_NTFY: {
		kind: 'choice',
		tier: 'advanced',
		group: 'Instance',
		readBy: 'app',
		values: ['on', 'off'],
		default: 'on',
		otherwise: 'refused',
		summary:
			'Whether members may have their alerts sent through ntfy. off stops every message to it; their address is kept.',
		page: 'configuration.md#alerts-sent-through-another-app'
	},
	BP_ALERT_GOTIFY: {
		kind: 'choice',
		tier: 'advanced',
		group: 'Instance',
		readBy: 'app',
		values: ['on', 'off'],
		default: 'on',
		otherwise: 'refused',
		summary:
			'Whether members may have their alerts sent through Gotify. off stops every message to it; their address is kept.',
		page: 'configuration.md#alerts-sent-through-another-app'
	},
	BP_ALERT_APPRISE: {
		kind: 'choice',
		tier: 'advanced',
		group: 'Instance',
		readBy: 'app',
		values: ['on', 'off'],
		default: 'on',
		otherwise: 'refused',
		summary:
			'Whether members may have their alerts sent through an Apprise API server. off stops every message to it; their address is kept.',
		page: 'configuration.md#alerts-sent-through-another-app'
	},

	// ── Accounts and sessions ───────────────────────────────────────────────────────────────────
	PASSWORD_HASH_COST: {
		kind: 'integer',
		tier: 'common',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 12,
		min: 12,
		max: 15,
		unit: '(bcrypt cost, each step doubles the time)',
		ceiling:
			'Each step doubles the time every sign-in takes: measured at 160 ms at 12 and 1.3 s at 15, so a higher value turns the sign-in form into a way to exhaust the server.',
		summary:
			'The bcrypt work factor for stored passwords. Raising it slows every sign-in, on purpose.',
		page: 'configuration.md#passwords-and-sessions'
	},
	SESSION_TTL_DAYS: {
		kind: 'integer',
		tier: 'common',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 30,
		min: 1,
		max: 400,
		unit: 'days',
		ceiling:
			'Chrome and Firefox keep a cookie for at most 400 days whatever the server asks, the limit the IETF cookie draft recommends, so a longer lifetime mostly keeps a copied cookie usable.',
		summary: 'How long a sign-in lasts before the user must sign in again.',
		page: 'configuration.md#passwords-and-sessions'
	},
	BP_SESSION_IDLE_TIMEOUT_HOURS: {
		kind: 'integer',
		tier: 'common',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 168,
		min: 1,
		max: 720,
		unit: 'hours',
		ceiling:
			'720 hours is 30 days, the default sign-in lifetime, so a longer inactivity timeout would never end a session before SESSION_TTL_DAYS does at its default.',
		summary: 'How long a sign-in can go unused before it ends, within its lifetime.',
		page: 'configuration.md#passwords-and-sessions'
	},
	BP_ACCESS_CONFIRMATION_MINUTES: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 15,
		min: 1,
		max: 120,
		unit: 'minutes',
		ceiling:
			'120 minutes is the window GitHub uses for the same confirmation; during it, anyone at the unlocked device can log out the other sessions.',
		summary:
			'How long confirming access with a password or a code lets a session log out others without asking again.',
		page: 'configuration.md#passwords-and-sessions'
	},
	BP_API: {
		kind: 'choice',
		tier: 'advanced',
		group: 'Accounts and sessions',
		readBy: 'app',
		values: ['on', 'read_only', 'off'],
		default: 'on',
		otherwise: 'refused',
		summary:
			'What members can do through the API with access tokens: read and change their own account, or read it alone with read_only. off closes it, tokens already created included.',
		page: 'configuration.md#the-api'
	},
	BP_API_ASSISTANT: {
		kind: 'choice',
		tier: 'advanced',
		group: 'Accounts and sessions',
		readBy: 'app',
		values: ['on', 'read_only', 'off'],
		default: 'on',
		otherwise: 'refused',
		summary:
			"What an AI assistant can do through BudgetPilot's MCP server: what its token and BP_API allow, read alone with read_only, or nothing with off. Another program with the same token is not affected.",
		page: 'configuration.md#the-api'
	},
	BP_API_TOKEN_MIN_DAYS: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 1,
		min: 1,
		max: 365,
		unit: 'days',
		ceiling: 'A token that has to last over a year is easier to forget than to renew.',
		summary: 'The shortest life a member can give an access token.',
		page: 'configuration.md#the-api'
	},
	BP_API_TOKEN_MAX_DAYS: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 365,
		min: 1,
		max: 3650,
		unit: 'days',
		ceiling:
			'Ten years is the longest: every token ends, so one forgotten in an old script does too.',
		summary:
			'The longest an access token works, counted from its creation. Lowering it also ends the tokens already older.',
		page: 'configuration.md#the-api'
	},
	BP_API_TOKENS_PER_MEMBER: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 20,
		min: 1,
		max: 100,
		unit: 'tokens',
		ceiling: 'A hundred is more than one for each script, and the list on the page is read whole.',
		summary: 'How many access tokens a member can have at once.',
		page: 'configuration.md#the-api'
	},
	BP_API_RATE_LIMIT_PER_MINUTE: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 60,
		min: 1,
		max: 600,
		unit: 'requests',
		ceiling:
			'600 a minute is ten a second for one member: past that, one looping script can keep the server from answering everybody else.',
		summary:
			'How many API requests a member can make in a minute, all their access tokens together.',
		page: 'configuration.md#the-api'
	},
	BP_API_CONCURRENT_REQUESTS: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 3,
		min: 1,
		max: 20,
		unit: 'requests',
		ceiling: 'Twenty heavy reads together already hold the database for everybody else.',
		summary:
			'How many API requests a member can have running at the same time, all their access tokens together.',
		page: 'configuration.md#the-api'
	},
	BP_API_WRITES_PER_DAY: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 200,
		min: 1,
		max: 10_000,
		unit: 'changes',
		ceiling:
			'10,000 a day is about one every nine seconds: past that, a leaked token fills an account faster than its owner notices.',
		summary:
			"How many changes the API can make to a member's account in 24 hours, all their access tokens together.",
		page: 'configuration.md#the-api'
	},
	BP_API_DELETIONS_PER_DAY: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 50,
		min: 1,
		max: 1000,
		unit: 'deletions',
		ceiling:
			'Each one waits for the member to look at it: past a thousand a day nobody reads the list, and a leaked token hides what matters in it.',
		summary:
			"How many deletions the API can ask for in a member's account in 24 hours, all their access tokens together.",
		page: 'configuration.md#the-api'
	},
	BP_API_DELETE_DELAY_DAYS: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 7,
		min: 1,
		max: 30,
		unit: 'days',
		ceiling: 'After a month a member no longer remembers which script asked, or why.',
		summary:
			'How many days a deletion asked for through the API waits, while the member can still keep what it names.',
		page: 'configuration.md#the-api'
	},
	BP_PASSWORD_MIN_LENGTH: {
		kind: 'integer',
		tier: 'common',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 12,
		min: 12,
		max: 64,
		unit: 'characters',
		ceiling:
			'ASVS 5.0.0 asks that a password of 64 characters stays allowed, and bcrypt reads no more than 72 bytes.',
		summary:
			'The shortest password a member can choose. Passwords already in use keep working; NIST asks for 15 where two-factor authentication is not used.',
		page: 'configuration.md#passwords-and-sessions'
	},
	BP_REQUIRE_TWO_FACTOR: {
		kind: 'choice',
		tier: 'common',
		group: 'Accounts and sessions',
		readBy: 'app',
		values: ['off', 'admins', 'everyone'],
		default: 'off',
		otherwise: 'refused',
		summary:
			'Who must use two-factor authentication: nobody, the administrators or everyone. A member without it sets it up before anything else.',
		page: 'configuration.md#require-two-factor-authentication'
	},
	BP_SECURITY_EVENTS_RETENTION_DAYS: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 180,
		min: 1,
		max: 365,
		unit: 'days',
		ceiling:
			'A year is the upper end of the six months to one year the CNIL recommends keeping security records (Délibération n° 2021-122).',
		summary: "How long each member's recent security activity is kept and shown in Settings.",
		page: 'configuration.md#recent-security-activity'
	},
	INVITATION_TTL_HOURS: {
		kind: 'integer',
		tier: 'common',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 72,
		min: 1,
		max: 720,
		unit: 'hours',
		ceiling:
			'An invitation link is a credential anyone holding it can use. 720 hours is 30 days, the longest validity NIST SP 800-63B-4 gives a recovery code, for one sent by post abroad.',
		summary: 'How long an invitation link stays valid.',
		page: 'configuration.md#passwords-and-sessions'
	},
	BP_TEMPORARY_PASSWORD_HOURS: {
		kind: 'integer',
		tier: 'common',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 24,
		min: 1,
		max: 168,
		unit: 'hours',
		ceiling:
			'A temporary password opens the account to anyone who reads it where it was sent, and ASVS 5.0.0 (v5.0.0-6.4.1) asks for a short life. 168 hours is a week.',
		summary: 'How long a temporary password can be used to sign in, after a reset.',
		page: 'configuration.md#passwords-and-sessions'
	},
	BP_PASSWORD_RESET_MAIL: {
		kind: 'choice',
		tier: 'common',
		group: 'Accounts and sessions',
		readBy: 'app',
		values: ['on', 'off'],
		default: 'on',
		otherwise: 'refused',
		summary:
			'Whether a member can receive a link by email to choose a new password, once a mail server is set. off leaves the reset to an administrator.',
		page: 'configuration.md#passwords-and-sessions'
	},
	BP_SECURITY_MAIL: {
		kind: 'choice',
		tier: 'common',
		group: 'Accounts and sessions',
		readBy: 'app',
		values: ['on', 'off'],
		default: 'on',
		otherwise: 'refused',
		summary:
			'Whether a member is told by email that their password or two-factor authentication changed, or that somebody signed in from a new browser, once a mail server is set.',
		page: 'configuration.md#passwords-and-sessions'
	},
	BP_RATE_LIMIT_IPV6_PREFIX: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Accounts and sessions',
		readBy: 'app',
		default: 56,
		min: 32,
		max: 64,
		unit: 'bits',
		ceiling:
			'An end site is given a /64 at the least, so above 64 one subscriber holds more than one counter, and choosing a new address resets the per-address limit.',
		summary:
			'How many leading bits of an IPv6 address the per-address rate limits count as one client.',
		page: 'configuration.md#how-attempts-are-counted-per-address'
	},

	// ── Database ────────────────────────────────────────────────────────────────────────────────
	DATABASE_PROVIDER: {
		kind: 'choice',
		tier: 'essential',
		group: 'Database',
		readBy: 'app',
		values: ['sqlite', 'postgresql', 'postgres', 'mysql', 'mariadb'],
		default: 'sqlite',
		otherwise: 'refused',
		summary: 'Which database engine to use.',
		page: 'configuration.md#database'
	},
	DATABASE_URL: {
		kind: 'text',
		tier: 'essential',
		group: 'Database',
		readBy: 'app',
		secret: true,
		format: 'a connection string whose scheme matches DATABASE_PROVIDER',
		default: 'file:/data/budgetpilot.db in the image',
		summary: 'Where the database is. With a server engine it carries the password.',
		page: 'configuration.md#database'
	},
	BP_UPDATE_COPY: {
		kind: 'choice',
		tier: 'advanced',
		group: 'Database',
		readBy: 'app',
		values: ['on', 'off'],
		default: 'on',
		otherwise: 'refused',
		summary:
			'Whether the container copies a SQLite database before an update changes it. With off, the only way back to the previous version is your own backup.',
		page: 'configuration.md#the-copy-made-before-an-update'
	},
	BP_UPDATE_COPY_DAYS: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Database',
		readBy: 'app',
		default: 7,
		min: 1,
		max: 30,
		unit: 'days',
		ceiling: 'The copy still holds what members have deleted since the update.',
		summary: 'How long the copy made before an update is kept once the update is done.',
		page: 'configuration.md#the-copy-made-before-an-update'
	},
	DATABASE_PASSWORD: {
		kind: 'text',
		tier: 'common',
		group: 'Database',
		readBy: 'compose',
		secret: true,
		format: '64 hexadecimal characters (`openssl rand -hex 32`)',
		summary:
			'Password of the database server the PostgreSQL and MySQL Compose overlays start. SQLite ignores it.',
		page: 'database-providers.md'
	},
	DATABASE_PASSWORD_FILE: {
		kind: 'text',
		tier: 'advanced',
		group: 'Database',
		readBy: 'app',
		secret: true,
		format: 'the path of a file holding the value; set this or DATABASE_PASSWORD, never both',
		summary:
			'The database password read from a file and put into DATABASE_URL, which then holds the user and no password.',
		page: 'configuration.md#secrets-in-files'
	},

	// ── Reverse proxy ───────────────────────────────────────────────────────────────────────────
	TRUSTED_PROXIES: {
		kind: 'text',
		tier: 'common',
		group: 'Reverse proxy',
		readBy: 'app',
		format: 'comma-separated IP addresses or CIDR ranges',
		summary:
			'The proxies whose X-Forwarded-For header is believed. Unset, the connecting address is the client.',
		page: 'reverse-proxy.md'
	},
	BP_PROXY_IPV6: {
		kind: 'text',
		tier: 'advanced',
		group: 'Reverse proxy',
		readBy: 'compose',
		format: 'true, or false on a host whose kernel has IPv6 off',
		default: 'true',
		summary:
			'Whether the network of the bundled Caddy overlay carries IPv6, so that each IPv6 visitor reaches the app with their own address.',
		page: 'reverse-proxy.md#visitors-who-share-one-address'
	},
	ADDRESS_HEADER: {
		kind: 'text',
		tier: 'advanced',
		group: 'Reverse proxy',
		readBy: 'app',
		format: 'must stay unset',
		summary:
			'Read by the Node adapter, which would trust the header from anyone. The app refuses to start when it is set; use TRUSTED_PROXIES.',
		page: 'reverse-proxy.md'
	},
	XFF_DEPTH: {
		kind: 'text',
		tier: 'advanced',
		group: 'Reverse proxy',
		readBy: 'app',
		format: 'must stay unset',
		summary:
			'Read by the Node adapter together with ADDRESS_HEADER. The app refuses to start when it is set; use TRUSTED_PROXIES.',
		page: 'reverse-proxy.md'
	},

	// ── Mail ───────────────────────────────────────────────────────────────────────────────────────────
	BP_SMTP_HOST: {
		kind: 'text',
		tier: 'common',
		group: 'Mail',
		readBy: 'app',
		format: 'the name or address of the server, without a port',
		summary: 'The mail server the app sends through. Leave it out and the app sends no mail.',
		page: 'configuration.md#mail'
	},
	BP_SMTP_PORT: {
		kind: 'integer',
		tier: 'common',
		group: 'Mail',
		readBy: 'app',
		default: 587,
		min: 1,
		max: 65_535,
		unit: '(a TCP port)',
		ceiling: 'No TCP port is higher.',
		summary: 'The port of the mail server, usually 587 or 465.',
		page: 'configuration.md#mail'
	},
	BP_SMTP_SECURITY: {
		kind: 'choice',
		tier: 'advanced',
		group: 'Mail',
		readBy: 'app',
		values: ['auto', 'tls', 'starttls', 'off'],
		default: 'auto',
		otherwise: 'refused',
		summary:
			'How the connection is encrypted. auto starts with TLS on port 465 and requires STARTTLS on any other; off sends in the clear, and is refused with a password.',
		page: 'configuration.md#mail'
	},
	BP_SMTP_USER: {
		kind: 'text',
		tier: 'common',
		group: 'Mail',
		readBy: 'app',
		format: 'the user name the mail provider gives, often the email address',
		summary:
			'The account the app signs in to the mail server with. Leave it out if the server asks for none.',
		page: 'configuration.md#mail'
	},
	BP_SMTP_PASSWORD: {
		kind: 'text',
		tier: 'common',
		group: 'Mail',
		readBy: 'app',
		secret: true,
		format: 'the password the mail provider gives, often one made for an app',
		summary: 'The password of BP_SMTP_USER.',
		page: 'configuration.md#mail'
	},
	BP_SMTP_PASSWORD_FILE: {
		kind: 'text',
		tier: 'advanced',
		group: 'Mail',
		readBy: 'app',
		secret: true,
		format: 'the path of a file holding the value; set this or BP_SMTP_PASSWORD, never both',
		summary: 'BP_SMTP_PASSWORD read from a file, such as a Compose or systemd secret.',
		page: 'configuration.md#secrets-in-files'
	},
	BP_SMTP_FROM: {
		kind: 'text',
		tier: 'common',
		group: 'Mail',
		readBy: 'app',
		format: 'one email address',
		default: 'BP_SMTP_USER, when it is an email address',
		summary: 'The address mail is sent from.',
		page: 'configuration.md#mail'
	},

	// ── Uploads and imports ─────────────────────────────────────────────────────────────────────
	BODY_SIZE_LIMIT: {
		kind: 'text',
		tier: 'advanced',
		group: 'Uploads and imports',
		readBy: 'adapter-node',
		format: 'a number of bytes',
		default: '41000000 in the image and the Compose files',
		summary:
			'The largest request body accepted, with room for the largest backup BP_BACKUP_MAX_MB allows. The 21000000 of earlier versions is read as 41000000. It does not change the limits on a statement, a receipt or a backup.',
		page: 'configuration.md#upload-size'
	},
	IMPORT_XLSX_MAX_UNCOMPRESSED_MB: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Uploads and imports',
		readBy: 'app',
		default: 8,
		min: 1,
		max: 32,
		unit: 'megabytes',
		ceiling:
			'A workbook expanding to 32 MB takes about a second to parse and holds the server while it does (#254).',
		summary: 'How much an uploaded .xlsx file may expand to when unpacked.',
		page: 'configuration.md#upload-size'
	},
	BACKUP_MAX_JSON_NODES: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Uploads and imports',
		readBy: 'app',
		default: 2_000_000,
		min: 1,
		max: 4_000_000,
		unit: 'values',
		ceiling:
			'A backup carrying 4,000,000 values already costs about 214 MB of memory to parse, before any validation runs (#276).',
		summary: 'How many separate values a restored backup may contain.',
		page: 'configuration.md#backup-size'
	},
	BP_BACKUP_MAX_MB: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Uploads and imports',
		readBy: 'app',
		default: 20,
		min: 1,
		max: 40,
		unit: 'megabytes',
		ceiling:
			'A backup of 40 MB, about 80,000 transactions, already takes 30 seconds and up to 2 GB of memory to restore.',
		summary: 'The largest backup a member may restore, receipts aside.',
		page: 'configuration.md#backup-size'
	},
	BP_IMPORT_MAX_ROWS: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Uploads and imports',
		readBy: 'app',
		default: 1_000,
		min: 100,
		max: 5_000,
		unit: 'transactions',
		ceiling:
			'Importing 5,000 transactions already takes 12 to 21 seconds, and no page of the app waits longer than a reverse proxy does, 60 seconds for many.',
		summary:
			'How many transactions one statement may hold. The size of the file follows: 256 bytes for each, and never less than 256 KB.',
		page: 'configuration.md#upload-size'
	},
	CSV_MAX_COLUMNS: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Uploads and imports',
		readBy: 'app',
		default: 512,
		min: 1,
		max: 4_096,
		unit: 'columns',
		ceiling:
			'The column count multiplies the cost of every row the parser reads, and no bank export comes near it.',
		summary: 'How many columns an imported statement may have.',
		page: 'configuration.md#how-many-columns-a-statement-may-have'
	},
	COLUMN_MAPPINGS_PER_USER: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Uploads and imports',
		readBy: 'app',
		default: 50,
		min: 1,
		max: 500,
		unit: 'mappings',
		ceiling:
			'Every saved mapping is compared against each upload, so the count bounds the work one upload causes.',
		summary: 'How many saved column mappings one account may keep.',
		page: 'configuration.md#how-many-column-mappings-one-account-may-keep'
	},
	IMPORT_RATE_LIMIT_MAX_ATTEMPTS: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Uploads and imports',
		readBy: 'app',
		default: 60,
		min: 1,
		max: 240,
		unit: 'uploads per 15 minutes',
		ceiling:
			'Above 240 the limit no longer stops one account from keeping the parser busy for everyone.',
		summary: 'How many statement uploads one account may make in 15 minutes.',
		page: 'configuration.md#how-many-uploads-one-account-may-make'
	},
	BP_EXPORTS_PER_15_MINUTES: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Uploads and imports',
		readBy: 'app',
		default: 30,
		min: 1,
		max: 120,
		unit: 'exports',
		ceiling:
			'At 120, one member with 20,000 transactions can already keep the server busy for a fifth of the time.',
		summary:
			'How many exports one member can make in 15 minutes, transactions and backup together.',
		page: 'configuration.md#how-many-exports-one-member-can-make'
	},
	BP_RECEIPT_MAX_MB: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Uploads and imports',
		readBy: 'app',
		default: 10,
		min: 1,
		max: 20,
		unit: 'megabytes',
		ceiling: 'The largest receipt a backup can bring back is 20 MB.',
		summary: 'The largest receipt a transaction accepts.',
		page: 'configuration.md#receipts'
	},
	BP_RECEIPTS_MEMBER_QUOTA_MB: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Uploads and imports',
		readBy: 'app',
		default: 1024,
		min: 1,
		max: 3072,
		unit: 'megabytes',
		ceiling:
			'A backup holds every receipt, and the zip format it is written in stops being readable everywhere at 4 GB.',
		summary: 'How much room the receipts of one member may take.',
		page: 'configuration.md#receipts'
	},
	BP_RECEIPTS_DIR: {
		kind: 'text',
		tier: 'advanced',
		group: 'Uploads and imports',
		readBy: 'app',
		format: 'a directory the app can write to',
		default: '/data/receipts in the image; ./receipts elsewhere',
		summary:
			'Where the files attached to transactions are kept. Back it up with the database: a copy of one without the other is incomplete.',
		page: 'configuration.md#receipts'
	},
	BP_TRANSFER_PAIR_WINDOW_DAYS: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Uploads and imports',
		readBy: 'app',
		default: 5,
		min: 1,
		max: 31,
		unit: 'days',
		ceiling:
			'Past a month, a monthly saving of the same amount meets its own previous month, so the two months become two candidates and nothing is proposed.',
		summary:
			'How many days apart the two sides of a transfer between your own accounts may be dated and still be proposed as a pair.',
		page: 'configuration.md#how-far-apart-the-two-sides-of-a-transfer-may-be'
	},

	// ── Bank sync ───────────────────────────────────────────────────────────────────────────────
	BANK_SYNC_ENABLED: {
		kind: 'choice',
		tier: 'common',
		group: 'Bank sync',
		readBy: 'app',
		values: ['false', 'true'],
		default: 'false',
		otherwise: 'treated as false',
		summary: 'Turns on bank synchronisation through Enable Banking.',
		page: 'bank-sync.md'
	},
	BANK_SYNC_ALLOWED_HOSTS: {
		kind: 'text',
		tier: 'advanced',
		group: 'Bank sync',
		readBy: 'app',
		format: 'comma-separated host names; a value replaces the default',
		default: 'api.enablebanking.com',
		summary: 'The only hosts bank synchronisation may call, always over https.',
		page: 'bank-sync.md'
	},
	BANK_SYNC_REDIRECT_ALLOWED_ORIGINS: {
		kind: 'text',
		tier: 'common',
		group: 'Bank sync',
		readBy: 'app',
		format: 'comma-separated origins, exactly as registered with Enable Banking',
		summary: 'The origins a bank consent may return to. Unset, no bank connection can start.',
		page: 'bank-sync.md'
	},
	BANK_SYNC_FIRST_LOOKBACK_DAYS: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Bank sync',
		readBy: 'app',
		default: 90,
		min: 1,
		max: 3650,
		unit: 'days',
		ceiling: 'Ten years is beyond what any bank serves through PSD2.',
		summary: 'How far back a first synchronisation asks the bank for transactions.',
		page: 'bank-sync.md'
	},
	ENABLE_BANKING_APP_ID: {
		kind: 'text',
		tier: 'common',
		group: 'Bank sync',
		readBy: 'app',
		format: 'the application id from the Enable Banking Control Panel',
		summary: 'Identifies this instance to Enable Banking.',
		page: 'bank-sync.md'
	},
	ENABLE_BANKING_PRIVATE_KEY: {
		kind: 'text',
		tier: 'common',
		group: 'Bank sync',
		readBy: 'app',
		secret: true,
		format: 'a PEM private key, newlines written as \\n; set this or the _PATH form, never both',
		summary: 'The private key that signs requests to Enable Banking, inline.',
		page: 'bank-sync.md'
	},
	ENABLE_BANKING_PRIVATE_KEY_PATH: {
		kind: 'text',
		tier: 'common',
		group: 'Bank sync',
		readBy: 'app',
		format: 'a path to a PEM file, readable by the app; set this or the inline form, never both',
		summary: 'The private key that signs requests to Enable Banking, as a file.',
		page: 'bank-sync.md'
	},
	ENABLE_BANKING_BASE_URL: {
		kind: 'text',
		tier: 'advanced',
		group: 'Bank sync',
		readBy: 'app',
		format: 'an https URL whose host is in BANK_SYNC_ALLOWED_HOSTS',
		default: 'https://api.enablebanking.com',
		summary: 'The Enable Banking API address.',
		page: 'bank-sync.md'
	},

	// ── AI connection ───────────────────────────────────────────────────────────────────────────
	// No feature calls the model in 1.3 (#1009, #1010): every row below is still registered and
	// checked at boot, so an .env written for 1.2 behaves the same, and each summary says so.
	LLM_ENABLED: {
		kind: 'choice',
		tier: 'common',
		group: 'AI connection',
		readBy: 'app',
		values: ['false', 'true'],
		default: 'false',
		otherwise: 'treated as false',
		summary:
			'Turns on the connection to a local model. No feature reads it (#1009); kept for a later one.',
		page: 'reference/ai-model.md'
	},
	LLM_PROVIDER: {
		kind: 'choice',
		tier: 'advanced',
		group: 'AI connection',
		readBy: 'app',
		values: ['ollama', 'openai-compatible'],
		default: 'ollama',
		otherwise: 'treated as the connection off',
		summary:
			'Which protocol the model server speaks: ollama, or openai-compatible for vLLM, llama.cpp and others. Any other value turns the connection off. No feature reads it (#1009); kept for a later one.',
		page: 'reference/ai-model.md'
	},
	BP_LLM_API_KEY: {
		kind: 'text',
		tier: 'advanced',
		group: 'AI connection',
		readBy: 'app',
		secret: true,
		format: 'the key the model server was started with',
		summary:
			'Sent to the model server with every request, with LLM_PROVIDER=openai-compatible only. No feature reads it (#1009); kept for a later one.',
		page: 'reference/ai-model.md'
	},
	BP_LLM_API_KEY_FILE: {
		kind: 'text',
		tier: 'advanced',
		group: 'AI connection',
		readBy: 'app',
		secret: true,
		format: 'the path of a file holding the value; set this or BP_LLM_API_KEY, never both',
		summary: 'BP_LLM_API_KEY read from a file, such as a Compose or systemd secret.',
		page: 'configuration.md#secrets-in-files'
	},
	LLM_BASE_URL: {
		kind: 'text',
		tier: 'common',
		group: 'AI connection',
		readBy: 'app',
		format: 'a URL whose host is in LLM_ALLOWED_HOSTS',
		default: 'http://127.0.0.1:11434',
		summary: 'Where the model server listens. No feature reads it (#1009); kept for a later one.',
		page: 'reference/ai-model.md'
	},
	LLM_MODEL: {
		kind: 'text',
		tier: 'common',
		group: 'AI connection',
		readBy: 'app',
		format: 'the name the model server lists, such as an Ollama tag',
		// A literal, not an import of `ai/qualification/qualified-model.json`: this module is a leaf the
		// image copies on its own for `scripts/log-pseudonym.mjs`, and an import it does not carry
		// stopped that tool (docker-smoke, #971). `qualifiedModel.spec.ts` holds it to the pin.
		default: 'gemma4:e4b',
		summary:
			'Which model the connection asks for. No feature reads it (#1009); kept for a later one.',
		page: 'reference/ai-model.md'
	},
	LLM_TIMEOUT_MS: {
		kind: 'integer',
		tier: 'advanced',
		group: 'AI connection',
		readBy: 'app',
		default: 45_000,
		min: 1,
		max: 600_000,
		unit: 'milliseconds',
		ceiling:
			'Ten minutes is longer than any proxy or browser keeps a request open, so a longer wait would never reach the reader.',
		summary:
			'How long to wait for the model once its server has answered, loading included. No feature reads it (#1009); kept for a later one.',
		page: 'reference/ai-model.md'
	},
	LLM_CONNECT_TIMEOUT_MS: {
		kind: 'integer',
		tier: 'advanced',
		group: 'AI connection',
		readBy: 'app',
		default: 2_000,
		min: 1,
		max: 60_000,
		unit: 'milliseconds',
		ceiling:
			'A model server that has not answered the first probe in a minute is not coming, and the page waits for this probe.',
		summary:
			'How long to wait for the model server to answer at all, before giving up. No feature reads it (#1009); kept for a later one.',
		page: 'reference/ai-model.md'
	},
	LLM_ALLOWED_HOSTS: {
		kind: 'text',
		tier: 'advanced',
		group: 'AI connection',
		readBy: 'app',
		format: 'comma-separated host names; a value replaces the default',
		default: 'localhost,127.0.0.1,[::1]',
		summary:
			'The only hosts the model may be reached on. No feature reads it (#1009); kept for a later one.',
		page: 'reference/ai-model.md'
	},
	LLM_HTTP_PERMITTED_HOSTS: {
		kind: 'text',
		tier: 'advanced',
		group: 'AI connection',
		readBy: 'app',
		format: 'comma-separated host names, added to the local ones',
		summary:
			'Hosts the model may be reached on over plain http rather than https. No feature reads it (#1009); kept for a later one.',
		page: 'reference/ai-model.md'
	},
	BP_LLM_QUEUE_DEPTH: {
		kind: 'integer',
		tier: 'advanced',
		group: 'AI connection',
		readBy: 'app',
		default: 2,
		min: 1,
		max: 8,
		unit: 'requests',
		ceiling:
			'One analysis runs at a time, so eight waiting is already minutes of queue: anyone further back is better told now that the model is busy.',
		summary:
			'How many analyses may wait while one is running, before the next is refused as busy. No feature reads it (#1009); kept for a later one.',
		page: 'reference/ai-model.md'
	},
	BP_LLM_USER_HOURLY: {
		kind: 'integer',
		tier: 'advanced',
		group: 'AI connection',
		readBy: 'app',
		default: 20,
		min: 1,
		max: 120,
		unit: 'analyses per hour',
		ceiling:
			'120 is one analysis every thirty seconds for an hour, already more than a person reading the card asks for.',
		summary:
			'How many analyses one account may start in an hour. No feature reads it (#1009); kept for a later one.',
		page: 'reference/ai-model.md'
	},
	BP_LLM_MODEL_DIGEST: {
		kind: 'text',
		tier: 'advanced',
		group: 'AI connection',
		readBy: 'app',
		format: '64 lowercase hexadecimal characters, the digest the model server lists for LLM_MODEL',
		summary:
			'Refuses to generate with any other model than this one, even under the same name. Detects a swap; it does not authenticate the server. With LLM_PROVIDER=ollama only. No feature reads it (#1009); kept for a later one.',
		page: 'reference/ai-model.md'
	},
	BP_OLLAMA_MEM_LIMIT: {
		kind: 'text',
		tier: 'advanced',
		group: 'AI connection',
		readBy: 'compose',
		format: 'a Docker memory size, such as 9g; 0 removes the bound',
		default: '9g',
		summary:
			'The most memory the Ollama container of the AI overlay may use. A model larger than this is stopped while it loads.',
		page: 'reference/ai-model.md'
	},
	BP_OLLAMA_PIDS_LIMIT: {
		kind: 'text',
		tier: 'advanced',
		group: 'AI connection',
		readBy: 'compose',
		format: 'a whole number of processes and threads; -1 removes the bound',
		default: '512',
		summary: 'The most processes and threads the Ollama container of the AI overlay may run.',
		page: 'reference/ai-model.md'
	},

	// ── Logging ─────────────────────────────────────────────────────────────────────────────────
	BP_LOG_LEVEL: {
		kind: 'choice',
		tier: 'common',
		group: 'Logging',
		readBy: 'app',
		values: LOG_LEVELS,
		default: DEFAULT_LOG_LEVEL,
		otherwise: 'refused',
		summary:
			'How much the app writes to its log. No level silences the startup line or a security warning.',
		page: 'logging.md'
	},
	BP_SECURITY_LOG: {
		kind: 'choice',
		tier: 'common',
		group: 'Logging',
		readBy: 'app',
		values: SECURITY_LOG_VALUES,
		default: DEFAULT_SECURITY_LOG,
		otherwise: 'refused',
		summary:
			'Whether security events are written. Off is announced at every start, and cannot be hidden.',
		page: 'logging.md'
	},
	BP_LOG_SEAL: {
		kind: 'choice',
		tier: 'common',
		group: 'Logging',
		readBy: 'app',
		values: LOG_SEAL_VALUES,
		default: DEFAULT_LOG_SEAL,
		otherwise: 'refused',
		summary:
			'Whether the log is sealed: signed, timestamped checkpoints that let a copy of the log be verified.',
		page: 'logging-howto.md#seal-the-log'
	},
	BP_LOG_SEAL_DIR: {
		kind: 'text',
		tier: 'advanced',
		group: 'Logging',
		readBy: 'app',
		format: 'a directory the app can write to',
		default: '/data/log-seal in the image; unset elsewhere',
		summary:
			'Where the seal key, its verification key and the link between starts are kept. Mount a directory here to keep the key outside the data volume.',
		page: 'logging-howto.md#seal-the-log'
	},
	BP_LOG_SEAL_INTERVAL: {
		kind: 'integer',
		tier: 'advanced',
		group: 'Logging',
		readBy: 'app',
		default: DEFAULT_LOG_SEAL_INTERVAL,
		min: MIN_LOG_SEAL_INTERVAL,
		max: MAX_LOG_SEAL_INTERVAL,
		unit: 'seconds',
		ceiling:
			'The lines of the last interval are not sealed yet, so above a day a copy taken daily could hold a whole day of lines no signature covers.',
		summary:
			'Seconds between two log checkpoints: the window in which the newest lines are not yet sealed.',
		page: 'logging-howto.md#seal-the-log'
	},

	// ── Server process ──────────────────────────────────────────────────────────────────────────
	NODE_ENV: {
		kind: 'text',
		tier: 'advanced',
		group: 'Server process',
		readBy: 'app',
		format: 'production; any other value is a development run',
		default: 'production in the image',
		summary: 'Production unless you run a development checkout. The image sets it for you.',
		page: 'configuration.md'
	},
	PORT: {
		kind: 'text',
		tier: 'advanced',
		group: 'Server process',
		readBy: 'app',
		format: 'a TCP port number',
		default: '3000',
		summary: 'The port the server listens on inside the container. Change APP_PORT instead.',
		page: 'configuration.md'
	},
	HOST: {
		kind: 'text',
		tier: 'advanced',
		group: 'Server process',
		readBy: 'adapter-node',
		format: 'an address to listen on',
		default: '0.0.0.0',
		summary: 'The address the server listens on inside the container.',
		page: 'configuration.md'
	}
} as const satisfies Record<string, Setting>;

export type SettingName = keyof typeof SETTINGS;
export type IntegerSettingName = {
	[K in SettingName]: (typeof SETTINGS)[K] extends { kind: 'integer' } ? K : never;
}[SettingName];

/**
 * The names that existed before R13 ruled that new ones start with `BP_`. Frozen: never added to.
 * A secret's file form is its name plus `_FILE` (owner, 2026-10-28, #826/#1099), whichever list the
 * name is on: `TOTP_ENCRYPTION_KEY_FILE` for a frozen name, `BP_<NAME>_FILE` for a new one. The R13
 * test in `settings.spec.ts` admits the first by that rule, and the second already starts with `BP_`.
 */
export const NAMES_BEFORE_THE_BP_PREFIX: readonly string[] = [
	'ORIGIN',
	'PUBLIC_INSTANCE',
	'REGISTRATION_MODE',
	'APP_PORT',
	'TOTP_ENCRYPTION_KEY',
	'RATE_LIMIT_HASH_SECRET',
	'BOOTSTRAP_TOKEN',
	'PASSWORD_HASH_COST',
	'SESSION_TTL_DAYS',
	'INVITATION_TTL_HOURS',
	'DATABASE_PROVIDER',
	'DATABASE_URL',
	'DATABASE_PASSWORD',
	'TRUSTED_PROXIES',
	'ADDRESS_HEADER',
	'XFF_DEPTH',
	'BODY_SIZE_LIMIT',
	'IMPORT_XLSX_MAX_UNCOMPRESSED_MB',
	'BACKUP_MAX_JSON_NODES',
	'CSV_MAX_COLUMNS',
	'COLUMN_MAPPINGS_PER_USER',
	'IMPORT_RATE_LIMIT_MAX_ATTEMPTS',
	'BANK_SYNC_ENABLED',
	'BANK_SYNC_ALLOWED_HOSTS',
	'BANK_SYNC_REDIRECT_ALLOWED_ORIGINS',
	'BANK_SYNC_FIRST_LOOKBACK_DAYS',
	'ENABLE_BANKING_APP_ID',
	'ENABLE_BANKING_PRIVATE_KEY',
	'ENABLE_BANKING_PRIVATE_KEY_PATH',
	'ENABLE_BANKING_BASE_URL',
	'LLM_ENABLED',
	'LLM_PROVIDER',
	'LLM_BASE_URL',
	'LLM_MODEL',
	'LLM_TIMEOUT_MS',
	'LLM_CONNECT_TIMEOUT_MS',
	'LLM_ALLOWED_HOSTS',
	'LLM_HTTP_PERMITTED_HOSTS',
	'NODE_ENV',
	'PORT',
	'HOST'
];
