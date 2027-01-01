/** What the link of the mail for a new address (#2030) adds to Settings, before its code. */
export const EMAIL_LINK_HASH = '#email-code-';

/** The code of such a link, or '' for any other hash. */
export const emailLinkCode = (hash: string): string =>
	/^#email-code-(\d{6})$/.exec(hash)?.[1] ?? '';
