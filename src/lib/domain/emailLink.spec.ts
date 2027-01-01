import { expect, it } from 'vitest';
import { EMAIL_LINK_HASH, emailLinkCode } from './emailLink';

it('reads the code of its own links only', () => {
	expect(emailLinkCode(`${EMAIL_LINK_HASH}012345`)).toBe('012345');
	for (const other of ['', '#email', `${EMAIL_LINK_HASH}12345`, `${EMAIL_LINK_HASH}1234567`]) {
		expect(emailLinkCode(other)).toBe('');
	}
});
