import {
	isInstanceSetting,
	isOffered,
	type InstanceSettingName
} from '../../domain/instanceSettings.ts';
import { SETTINGS } from './settings.ts';

/**
 * WHICH SOURCE WINS for a setting /admin can change (#1737): `.env`, then the value an administrator
 * stored, then the default. The readers are synchronous, so the stored values are held here and
 * `instance/settings.ts` fills them from the database.
 *
 * A LINE HOLDING THE DEFAULT DOES NOT FIX THE SETTING. `.env.example` shipped several of these lines
 * filled in up to 1.5, and Compose loads the whole file, so on an ordinary install the panel would
 * otherwise be locked by lines nobody chose. `BP_ADMIN_SETTINGS=off` is the way to forbid any change
 * from the web.
 *
 * ONE EXCEPTION, `BP_REQUIRE_TWO_FACTOR`: any line of it wins, `off` included. No template ever shipped
 * it filled in, and it is the way out when nobody can set two-factor up, on a server whose clock is
 * wrong for one.
 *
 * A leaf: the readers import it, so it imports none of them.
 */
let stored: ReadonlyMap<InstanceSettingName, string> = new Map();

/** Replaces what is held. A row the screen does not offer is left out, and its name returned. */
export function holdStoredSettings(rows: readonly { name: string; value: string }[]): string[] {
	const kept = new Map<InstanceSettingName, string>();
	const dropped: string[] = [];
	for (const { name, value } of rows) {
		if (isOffered(name, value)) kept.set(name, value);
		else dropped.push(name);
	}
	stored = kept;
	return dropped;
}

function leavesItToThePanel(name: InstanceSettingName, written: string | undefined): boolean {
	const value = written?.trim();
	if (!value) return true;
	if (name === 'BP_REQUIRE_TWO_FACTOR') return false;
	const setting = SETTINGS[name];
	return setting.kind === 'integer'
		? /^[0-9]+$/.test(value) && Number(value) === setting.default
		: value === setting.default;
}

/** Anything but `off` leaves the panel open here; a typo is refused at boot, before a request. */
export const panelIsOff = (env: NodeJS.ProcessEnv = process.env) =>
	env.BP_ADMIN_SETTINGS?.trim() === 'off';

/** Whether /admin shows the setting locked: a save of it would change nothing, or is forbidden. */
export function isFixedInEnv(name: InstanceSettingName, env = process.env): boolean {
	return panelIsOff(env) || !leavesItToThePanel(name, env[name]);
}

/** What a reader of `name` must use, where it used to use what `.env` holds. */
export function inForce(name: string, written: string | undefined): string | undefined {
	if (!isInstanceSetting(name) || panelIsOff() || !leavesItToThePanel(name, written)) {
		return written;
	}
	return stored.get(name) ?? written;
}
