import { fileURLToPath } from 'node:url';
import { satteri } from '@astrojs/markdown-satteri';
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import { linkCheck } from './src/lib/links.mjs';
import { repository, resolveLink, sidebar } from './src/lib/pages.mjs';

// Overridden where the site is served elsewhere: another host or path.
const site = process.env.DOCS_SITE ?? 'https://nonohm.github.io';
const base = process.env.DOCS_BASE ?? '/budgetpilot';

const docs = fileURLToPath(new URL('../docs/', import.meta.url));

/** Relative links between Markdown files work on GitHub; this makes the same links work here. */
const repositoryLinks = ({ fileURL }) => {
	const file = fileURL && fileURLToPath(fileURL);
	if (!file?.startsWith(docs)) return undefined;
	const page = file.slice(docs.length).replaceAll('\\', '/').replace(/\.md$/, '');
	const rewrite = (node, context) => {
		const url = resolveLink(node.url, page, base);
		if (url) context.setProperty(node, 'url', url);
	};
	return { name: 'repository-links', link: rewrite, definition: rewrite };
};

export default defineConfig({
	site,
	base,
	trailingSlash: 'always',
	markdown: { processor: satteri({ mdastPlugins: [repositoryLinks] }) },
	vite: { server: { fs: { allow: ['..'] } } },
	integrations: [
		starlight({
			title: 'BudgetPilot',
			description: 'Install, use and run BudgetPilot, a budget app you host yourself.',
			logo: {
				light: '../static/brand/logo-light.svg',
				dark: '../static/brand/logo-dark.svg',
				replacesTitle: true
			},
			favicon: '/favicon.svg',
			customCss: ['./src/styles/brand.css'],
			// The root locale has no prefix, so a translation can be added later under its own
			// (`/fr/`) without moving an English page.
			locales: { root: { label: 'English', lang: 'en' } },
			social: [{ icon: 'github', label: 'GitHub', href: repository }],
			markdown: { processedDirs: ['../docs'] },
			sidebar
		}),
		linkCheck(base)
	]
});
