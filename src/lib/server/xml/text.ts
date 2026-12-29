/** What XML 1.0 cannot hold, even escaped. A lone surrogate becomes U+FFFD once in UTF-8. */
// eslint-disable-next-line no-control-regex
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

export const withoutNonXml = (value: string) => value.replace(NOT_XML, '');

/** For the content of an element or of a quoted attribute (ASVS v5.0.0-1.2.1). */
export const escapeXml = (value: string) =>
	value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/\r/g, '&#13;');
