import { browserCookie } from './browserCookie';

/**
 * How many days ahead a screen looks (#1739). A cookie per browser, like the rows of a long table:
 * it changes what this screen shows and no stored figure, and the server reads it before the first
 * paint. Each default is what the screen showed before there was a choice.
 */
export const BILLS_DAYS_COOKIE = 'bp-bills';
export const FORECAST_DAYS_COOKIE = 'bp-forecast';

export const BILLS_DAYS = [7, 30, 90] as const;
export const DEFAULT_BILLS_DAYS = 30;
export const FORECAST_DAYS = [30, 90, 180] as const;
export const DEFAULT_FORECAST_DAYS = 90;

export type BillsDays = (typeof BILLS_DAYS)[number];
export type ForecastDays = (typeof FORECAST_DAYS)[number];

/** A value the browser sends is a claim: anything outside the list is the default. */
export const parseBillsDays = (raw: string | undefined): BillsDays =>
	BILLS_DAYS.find((days) => String(days) === raw) ?? DEFAULT_BILLS_DAYS;
export const parseForecastDays = (raw: string | undefined): ForecastDays =>
	FORECAST_DAYS.find((days) => String(days) === raw) ?? DEFAULT_FORECAST_DAYS;

export const billsDaysCookie = (days: BillsDays, secure: boolean): string =>
	browserCookie(BILLS_DAYS_COOKIE, String(days), secure);
export const forecastDaysCookie = (days: ForecastDays, secure: boolean): string =>
	browserCookie(FORECAST_DAYS_COOKIE, String(days), secure);
