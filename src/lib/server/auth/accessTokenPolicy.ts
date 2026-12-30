import { OperatorFacingError } from '$lib/server/operatorFacingError';
import { readChoiceSetting, readIntegerSetting } from '$lib/server/env/readSetting';
import type { TokenLife } from '$lib/domain/accessTokens';

/**
 * What the person who runs the instance decides about the API (#1523). Read at each use, so a value
 * changed while the server runs is the one in force.
 */
export const isApiOn = (): boolean => readChoiceSetting('BP_API') !== 'off';

/** Whether BudgetPilot's own MCP server gets an answer (#1636). `BP_API` comes first. */
export const assistantsAllowed = (): boolean => readChoiceSetting('BP_API_ASSISTANT') !== 'off';

/**
 * Off, or `read_only` (#1738), a token changes nothing whatever it was created for. An assistant has
 * a setting of its own on top (#1636), which can only take away.
 */
export const apiTakesChanges = ({ assistant = false } = {}): boolean =>
	readChoiceSetting('BP_API') === 'on' &&
	(!assistant || readChoiceSetting('BP_API_ASSISTANT') === 'on');

/**
 * The shortest and the longest life a member can give a token, in days. One may come from `.env` and
 * the other from the admin page (#1737), so they can cross while the server runs: the longest wins.
 */
export function tokenLife(): TokenLife {
	const { min, max } = readTokenLife();
	return { min: Math.min(min, max), max };
}

const readTokenLife = (): TokenLife => ({
	min: readIntegerSetting('BP_API_TOKEN_MIN_DAYS'),
	max: readIntegerSetting('BP_API_TOKEN_MAX_DAYS')
});

export function assertApiConfigured(): void {
	readChoiceSetting('BP_API');
}
export function assertApiAssistantConfigured(): void {
	readChoiceSetting('BP_API_ASSISTANT');
}

/** The rule across the two. One that cannot be read is reported by its own check, not again here. */
export function assertApiTokenLifeConfigured(): void {
	let life: TokenLife;
	try {
		life = readTokenLife();
	} catch {
		return;
	}
	if (life.min > life.max) {
		throw new OperatorFacingError(
			`BP_API_TOKEN_MIN_DAYS=${life.min} is above BP_API_TOKEN_MAX_DAYS=${life.max}, so no access token could be created. ` +
				'Lower the first or raise the second. To turn the API off, write BP_API=off.'
		);
	}
}
