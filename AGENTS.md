# Hayward’s Family Ice Cream — Milford

Astro and EmDash on Cloudflare Workers, D1 and R2. This is the Milford stand at 383 Elm Street, the same business as the live site.

## Commands

- `npm run dev`: local server and simulated Cloudflare bindings.
- `npm test`: the seed on EmDash's real tables, Square against a stand-in, schedule, cache.
- `npm run typecheck`: Astro/TypeScript checks.
- `npm run format` and `npm run lint`: oxfmt and oxlint. CI fails on unformatted code or any lint finding. `npx oxlint --fix` adds the blank lines lint asks for; add the ones it can't see yourself: after interfaces, after guard clauses, between groups of one-line consts.
- `npm run build`: Cloudflare Worker production build.
- Merging to `main` deploys the live site (`.github/workflows/deploy.yml`). Never merge or push to `main` without a yes.

Read README.md first. EmDash's docs: https://docs.emdashcms.com/

## Architecture

- One owner per fact: Square has the menu and the flavors, EmDash has everything else. The one copy is Flavors' entries (`src/square/copy.ts`): staff edit them, Square wins, and pages never read them.
- `src/square/`: the only code that talks to Square. Pages and the admin read `snapshot()`. Every write goes through the gate in `flavors.ts`; never add a way around it.
- `seed/seed.json`: schema and starting content, the only definition of both. Keep the forms short: add a field only when staff will use it. `seed/square.json`: the menus and flavors a new copy starts with.
- `src/lib/site.ts`: store info, pages and their bands. `src/lib/catalog.ts`: the menu and flavors as pages show them. `src/lib/schedule.ts`: which period is on.
- `src/square/stand-in.ts`: previews change this in place of Square. Never let a preview build reach Square.
- `src/admin/`: Tub counts and Square in the admin, and what Flavors adds to EmDash's own list and editor.
- `src/layouts/Base.astro`: common masthead, menu, SEO hooks and footer.
- `src/pages/`: server-rendered pages. Words staff might change come from EmDash; plain interface labels (Menu, Close, Call) stay in the code.
- `src/styles/theme.css`: responsive newspaper design.
- `seed/photos.json`: the starting photos. The files are only in production's bucket; never commit photos or delete them there. `npm run photos` downloads them for local work.
- `scripts/preview.mjs`, `scripts/clone.mjs`, `src/lib/new-fields.ts`, `tests/clone.test.mjs`, `tests/database.mjs`, `.github/workflows/previews.yml`: the same files as in Pizza Academy and Magnusson Farm. Keep Hayward's own names out of them; those go in `preview.config.mjs`.
- `scripts/clone.mjs`: what a new preview copies from production. Private data stays out because only listed tables are copied. Add new kinds of content there, never accounts or secrets.
- `public/`: authentic logo and favicons only (`brand/`, `favicon.ico`, `apple-touch-icon.png`); a test rejects leftover static build output. See `docs/assets.md`.
- `docs/history-research.md`: sources, contradictions and unresolved dates.

All CMS pages remain server-rendered. Never infer gluten-free or other allergen safety from an empty allergen list. Do not invent prices, closing times or a founding year. Use high-contrast type, the red logo and existing Milford photos. Do not commit `.env`, local D1 state, credentials or node_modules. Preserve EmDash's Cloudflare worker and loader wiring. Run browser QA when changing layout or interactions.
