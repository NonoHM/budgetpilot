# Documentation website

The site built from [`docs/`](../docs/README.md) with [Starlight](https://starlight.astro.build/).
`docs/` stays the only source: nothing is copied here, and the pages stay plain Markdown for GitHub.

```sh
cd website
npm ci
npm run dev     # http://localhost:4321/budgetpilot/
npm test
npm run build   # static files in dist/, and fails on a broken link
```

- **Add or move a page**: edit [`docs-map.mjs`](./docs-map.mjs). It is the menu and the list of what
  is published. A page it does not name fails the build.
- **Change the look**: edit [`src/styles/brand.css`](./src/styles/brand.css). Fonts and logo are the
  app's own files.
- **Publish it**: nothing to do. Each release publishes its own `docs/` to GitHub Pages
  ([workflow](../.github/workflows/docs-site.yml)); a pull request only builds the site.
- **Serve it elsewhere**: set `DOCS_SITE` and `DOCS_BASE` at build time, such as
  `DOCS_SITE=https://docs.example.org DOCS_BASE=/`.

`overrides` in `package.json` lifts two parsers `svgo` pins to versions with known advisories. Remove
them once `npm audit` is clean without them.

Its dependencies are its own: none of them reaches the app or its image. The built site loads nothing
from a third party.
