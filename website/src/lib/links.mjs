import { existsSync, globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { repository } from './pages.mjs';

/**
 * Every link of the built site that leads nowhere: a page or a file the site does not have, an
 * anchor its page does not have, a repository file that does not exist.
 *
 * It reads the built HTML, so it judges the address a reader follows and not the one that was meant.
 *
 * @param {Map<string, string>} pages HTML by address, base included: `/budgetpilot/using/`
 * @param {(address: string) => boolean} hasAsset
 * @param {(path: string) => boolean} inRepository
 */
export function findBrokenLinks(pages, hasAsset, inRepository) {
	const ids = new Map(
		[...pages].map(([address, html]) => [
			address,
			new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => decode(id)))
		])
	);
	const broken = [];
	const file = `${repository}/blob/main/`;
	for (const [address, html] of pages) {
		for (const [, raw] of html.matchAll(/<a\s[^>]*?href="([^"]*)"/g)) {
			const url = decode(raw);
			if (url.startsWith(file)) {
				if (!inRepository(url.slice(file.length).replace(/#.*/, '')))
					broken.push(`${address} -> ${url}`);
				continue;
			}
			if (/^[a-z][a-z\d+.-]*:/i.test(url)) continue;
			const { pathname, hash } = new URL(url, `http://site${address}`);
			const anchor = decodeURIComponent(hash.slice(1));
			const found = pages.has(pathname)
				? anchor === '' || anchor === '_top' || ids.get(pathname).has(anchor)
				: hasAsset(pathname);
			if (!found) broken.push(`${address} -> ${url}`);
		}
	}
	return [...new Set(broken)];
}

const decode = (text) =>
	text
		.replace(/&(?:amp|#38|#x26);/gi, '&')
		.replace(/&(?:quot|#34|#x22);/gi, '"')
		.replace(/&#39;/g, "'");

/** Fails the build on a broken link. */
export function linkCheck(base) {
	const root = base.replace(/\/$/, '');
	return {
		name: 'link-check',
		hooks: {
			'astro:build:done': ({ dir, logger }) => {
				const out = fileURLToPath(dir);
				const pages = new Map(
					globSync('**/index.html', { cwd: out }).map((file) => [
						`${root}/${file.replaceAll('\\', '/').replace(/index\.html$/, '')}`,
						readFileSync(new URL(file, dir), 'utf8')
					])
				);
				const broken = findBrokenLinks(
					pages,
					(address) =>
						address.startsWith(`${root}/`) &&
						existsSync(new URL(`.${address.slice(root.length)}`, dir)),
					(path) => existsSync(new URL(`../../../${path}`, import.meta.url))
				);
				if (broken.length > 0)
					throw new Error(`${broken.length} broken links:\n${broken.join('\n')}`);
				logger.info(`${pages.size} pages, no broken link`);
			}
		}
	};
}
