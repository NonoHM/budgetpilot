import { posix } from 'node:path';
import { homePage, internalDirectories, internalPages, sections } from '../../docs-map.mjs';

export const repository = 'https://github.com/NonoHM/budgetpilot';

const entries = sections.flatMap((section) =>
	section.pages.map((entry) => (typeof entry === 'string' ? { page: entry } : entry))
);

export const publishedPages = entries.map(({ page }) => page);

/** Address of a page on the site, without the base: `using/README` is served at `using`. */
export const slugOf = (page) => (page === homePage ? '' : page.replace(/\/README$/, ''));

/** @param {string[]} files every Markdown file under docs/, relative to it */
export function checkPagesAreListed(files) {
	const present = files
		.map((file) => file.replace(/\.md$/, ''))
		.filter((page) => !internalDirectories.some((directory) => page.startsWith(`${directory}/`)));
	const listed = [homePage, ...publishedPages, ...internalPages];
	const problems = [
		...present
			.filter((page) => !listed.includes(page))
			.map((page) => `docs/${page}.md is not listed`),
		...listed
			.filter((page) => !present.includes(page))
			.map((page) => `docs/${page}.md does not exist`),
		...listed
			.filter((page, i) => listed.indexOf(page) !== i)
			.map((page) => `docs/${page}.md is listed twice`)
	];
	if (problems.length > 0) throw new Error(`website/docs-map.mjs:\n${problems.join('\n')}`);
}

/**
 * The title and text of a page written for GitHub: a `#` heading, then prose. The site prints the
 * title itself, so the heading is taken out of the body and becomes the `title` Starlight requires.
 */
export function readPage(markdown) {
	const heading = /^\s*# (.+)\n/.exec(markdown);
	if (!heading) throw new Error('the page does not start with a "# " heading');
	const body = markdown.slice(heading[0].length);
	const title = plainText(heading[1]);
	const first = body.trimStart().split(/\n\s*\n/, 1)[0];
	const isProse = /^[\p{L}*_`[]/u.test(first);
	return { title, body, description: isProse ? shorten(plainText(first)) : undefined };
}

const plainText = (markdown) =>
	markdown
		.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
		.replace(/[*`]/g, '')
		.replace(/\s+/g, ' ')
		.trim();

function shorten(text, limit = 160) {
	if (text.length <= limit) return text;
	return `${text.slice(0, text.lastIndexOf(' ', limit - 1))}…`;
}

/**
 * Where a relative link of a `docs/` page leads on the site: a published page stays on the site,
 * anything else in the repository opens on GitHub. Returns undefined for a link to leave alone.
 */
export function resolveLink(url, fromPage, base = '/') {
	if (/^([a-z][a-z\d+.-]*:|\/|#)/i.test(url)) return undefined;
	const [, path, hash = ''] = /^([^#]*)(#.*)?$/.exec(url);
	const target = posix.join('docs', posix.dirname(fromPage), path);
	const page = /^docs\/(.+)\.md$/.exec(target)?.[1];
	if (page === homePage || publishedPages.includes(page)) {
		const slug = slugOf(page);
		return `${base.replace(/\/$/, '')}/${slug && `${slug}/`}${hash}`;
	}
	return `${repository}/blob/main/${target}${hash}`;
}

export const sidebar = sections.map(({ label, collapsed = false, pages }) => ({
	label,
	collapsed,
	items: pages.map((entry) =>
		typeof entry === 'string' ? slugOf(entry) : { slug: slugOf(entry.page), label: entry.label }
	)
}));
