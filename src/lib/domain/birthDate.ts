import { isStorableIsoDate } from './transaction';

/** The day typed, null when there is none, false for no real day or one to come. */
export function parseBirthDate(raw: string, now: Date): Date | null | false {
	if (!raw) return null;
	if (!isStorableIsoDate(raw)) return false;
	const day = new Date(`${raw}T00:00:00.000Z`);
	return day <= now && day;
}
