import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { docsSchema } from '@astrojs/starlight/schema';
import { checkPagesAreListed, publishedPages, readPage, slugOf } from './lib/pages.mjs';
import { readdir } from 'node:fs/promises';

const pages = glob({
	base: '../docs',
	pattern: publishedPages.map((page) => `${page}.md`),
	generateId: ({ entry }) => slugOf(entry.replace(/\.md$/, ''))
});

/**
 * The pages stay plain Markdown for GitHub: no front matter, which GitHub draws as a table. Their
 * title and description are read from the text instead.
 */
const docs = defineCollection({
	schema: docsSchema(),
	loader: {
		name: 'repository-docs',
		async load(context) {
			const files = await readdir(new URL('../docs/', context.config.root), { recursive: true });
			checkPagesAreListed(files.filter((file) => file.endsWith('.md')));
			const markdown = context.entryTypes.get('.md')!;
			const entryTypes = new Map(context.entryTypes).set('.md', {
				...markdown,
				async getEntryInfo(file) {
					const { title, description, body } = readPage(file.contents);
					const info = await markdown.getEntryInfo({ ...file, contents: body });
					return { ...info, data: { title, description, ...info.data } };
				}
			});
			await pages.load({ ...context, entryTypes });
		}
	}
});

export const collections = { docs };
