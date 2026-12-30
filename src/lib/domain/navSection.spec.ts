import { describe, expect, it } from 'vitest';
import { navSectionFor } from './navSection';

describe('navSectionFor', () => {
	// #1272: the old fallback named Dashboard for every unlisted path, so /categories and /admin
	// highlighted a page the member was not on (audit 2026-12-03).
	it.each([
		['/', 'dashboard'],
		['/transactions', 'transactions'],
		['/transactions/abc', 'transactions'],
		['/budgets', 'budgets'],
		['/upcoming-bills', 'upcoming-bills'],
		['/reports', 'reports'],
		['/rules', 'rules'],
		['/imports', 'imports'],
		['/import/columns', 'imports'],
		['/receipts', 'receipts'],
		['/net-worth', 'net-worth'],
		['/categories', 'categories'],
		['/alerts', 'alerts']
	])('%s belongs to %s', (path, section) => {
		expect(navSectionFor(path)).toBe(section);
	});

	it.each([
		'/admin',
		'/settings',
		'/settings/alerts',
		'/login',
		'/setup',
		'/constructor',
		'/toString',
		'/transactionsx'
	])('%s belongs to no section, so nothing is highlighted', (path) => {
		expect(navSectionFor(path)).toBeNull();
	});
});
