// Every page of the signed-in app that needs no id in its address. `hidden-amounts.spec.ts` fails when
// a new page is in neither list, so the specs that visit them all never miss one.
export const SHOWS_AMOUNTS = [
	'/',
	'/transactions',
	'/transactions/transfers',
	'/budgets',
	'/reports',
	'/net-worth',
	'/upcoming-bills',
	'/settings/accounts'
];
export const SHOWS_NONE_HERE = [
	'/alerts',
	'/categories',
	'/import',
	'/imports',
	'/imports/bank-connections',
	'/receipts',
	'/rules',
	'/settings',
	'/settings/alerts',
	'/settings/api',
	'/settings/api/deletions',
	'/settings/exchange-rates',
	'/settings/exchange-rates/typed',
	'/settings/remembered-accounts',
	'/settings/remembered-columns',
	'/settings/security-activity',
	'/settings/sessions',
	'/settings/tags'
];
