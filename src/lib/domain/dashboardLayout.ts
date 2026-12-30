import { arrangeable, type BlockLayout } from './blockLayout';

/**
 * The blocks of the dashboard (#1882), in the order of the default page. The period's figures and the
 * to-do list are not blocks: they always lead.
 */
export const dashboardBlocks = arrangeable({
	transactions: { main: true, min: 6, h: 18 },
	analysis: { main: true, min: 2, h: 2 },
	budgets: { main: false, min: 4, h: 7 },
	goals: { main: false, min: 4, h: 5 },
	bills: { main: false, min: 6, h: 10 },
	forecast: { main: false, min: 8, h: 8 }
});

export type DashboardBlock = (typeof dashboardBlocks.names)[number];
export type DashboardLayout = BlockLayout<DashboardBlock>;
