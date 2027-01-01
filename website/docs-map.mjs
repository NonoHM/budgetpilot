/**
 * What the site publishes from `docs/`, and in which order.
 *
 * Every page is in exactly one of the two lists. A page in neither fails the build, so a new file is
 * published by a decision and never by accident.
 *
 * A page is its path under `docs/`, without `.md`. The menu label is the page's own title, unless a
 * `label` shortens it here.
 */
export const sections = [
	{
		label: 'Install',
		pages: [
			'getting-started',
			'configuration',
			{ page: 'configuration-reference', label: 'All settings' },
			{ page: 'reverse-proxy', label: 'HTTPS with a reverse proxy' },
			{ page: 'database-providers', label: 'PostgreSQL or MySQL' },
			{ page: 'bank-sync', label: 'Bank sync' }
		]
	},
	{
		label: 'Use',
		pages: [
			{ page: 'using/README', label: 'Overview' },
			{ page: 'using/install-app', label: 'Install the app' },
			{ page: 'using/search', label: 'Find anything' },
			{ page: 'using/ask-the-assistant', label: 'Ask the assistant' },
			{ page: 'using/dashboard', label: 'Dashboard' },
			{ page: 'using/imports', label: 'Import a statement' },
			{ page: 'using/transactions', label: 'Transactions' },
			{ page: 'using/split-transactions', label: 'Split a transaction' },
			{ page: 'using/categories', label: 'Categories' },
			{ page: 'using/rules', label: 'Rules' },
			{ page: 'using/tags', label: 'Tags' },
			{ page: 'using/receipts', label: 'Receipts' },
			{ page: 'using/budgets', label: 'Budgets' },
			{ page: 'using/upcoming-bills', label: 'Upcoming bills' },
			{ page: 'using/cash-flow-forecast', label: 'Cash-flow forecast' },
			{ page: 'using/reports', label: 'Reports' },
			{ page: 'using/net-worth', label: 'Net worth' },
			{ page: 'using/savings-goals', label: 'Savings goals' },
			{ page: 'using/alerts', label: 'Alerts' },
			{ page: 'using/currencies', label: 'Currencies' },
			{ page: 'using/account', label: 'Account and settings' },
			{ page: 'using/two-factor', label: 'Two-factor authentication' },
			{ page: 'using/backup-restore', label: 'Export and restore' },
			{ page: 'using/api-access', label: 'Use it from a script' },
			{ page: 'using/ai-assistant', label: 'Ask an AI assistant' }
		]
	},
	{
		label: 'Run',
		collapsed: true,
		pages: [
			{ page: 'operations', label: 'Update, back up, move' },
			{ page: 'using/admin', label: 'Admin panel' },
			{ page: 'troubleshooting', label: 'Troubleshooting' },
			{ page: 'ban-failed-sign-ins', label: 'Ban failed sign-ins' },
			{ page: 'logging-tutorial', label: 'First look at the logs' },
			{ page: 'logging-howto', label: 'Read and check the log' },
			{ page: 'logging-collectors', label: 'Send logs to a collector' },
			{ page: 'logging', label: 'Log reference' },
			{ page: 'using/security-logging', label: 'What the log says about you' }
		]
	},
	{
		label: 'Reference',
		collapsed: true,
		pages: [
			{ page: 'reference/README', label: 'Overview' },
			{ page: 'reference/dashboard', label: 'Dashboard' },
			{ page: 'reference/imports', label: 'Imports' },
			{ page: 'reference/split-transactions', label: 'Split transactions' },
			{ page: 'reference/categories', label: 'Categories' },
			{ page: 'reference/rules', label: 'Rules' },
			{ page: 'reference/budgets', label: 'Budgets' },
			{ page: 'reference/upcoming-bills', label: 'Upcoming bills' },
			{ page: 'reference/cash-flow-forecast', label: 'Cash-flow forecast' },
			{ page: 'reference/reports', label: 'Reports' },
			{ page: 'reference/net-worth', label: 'Net worth' },
			{ page: 'reference/savings-goals', label: 'Savings goals' },
			{ page: 'reference/currencies', label: 'Currencies' },
			{ page: 'reference/account', label: 'Account settings' },
			{ page: 'reference/two-factor', label: 'Two-factor authentication' },
			{ page: 'reference/backup-restore', label: 'Backup and restore' },
			{ page: 'reference/api', label: 'API' },
			{ page: 'reference/ai-model', label: 'Local model connection' }
		]
	},
	{
		label: 'Why it works this way',
		collapsed: true,
		pages: [
			{ page: 'explanation/README', label: 'Overview' },
			{ page: 'explanation/what-this-does-not-do', label: 'What it does not do' },
			{ page: 'explanation/where-this-differs', label: 'How it differs' },
			{ page: 'explanation/filtered-row-amounts', label: 'Two amounts on a split row' },
			{ page: 'explanation/release-testing', label: 'How each release is tested' },
			{ page: 'explanation/security-verification', label: 'How security is verified' },
			{ page: 'explanation/data-classification', label: 'How data is classified' },
			{ page: 'explanation/logging-design', label: 'Why the log looks like this' }
		]
	}
];

/** Read on GitHub only: contributor and audit material. A link to one goes to GitHub. */
export const internalPages = [
	'explanation/brand-identity',
	'explanation/confidentiality-guards',
	'reference/aisvs-map',
	'reference/asvs-deltas',
	'reference/brand-assets',
	'reference/design-referential',
	'reference/testing-guides'
];

/** Whole directories that are never published. */
export const internalDirectories = [
	'audits',
	'reference/standards',
	'screenshots',
	'superpowers',
	'local'
];

/** `docs/README.md` is the index GitHub shows; the site's home page replaces it. */
export const homePage = 'README';
