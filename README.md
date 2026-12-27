# Hayward's Family Ice Cream

HaywardsFamilyIceCream.com on Astro + [EmDash](https://docs.emdashcms.com/), running on
Cloudflare Workers with D1 (content) and R2 (media).

Every fact has one owner:

- **Square** has the menu: which items there are, their headings and order, and the flavors with
  everything about them (type, description, allergens, half gallons, photo, sold out). The site
  keeps one checked copy, the snapshot, and pages read that.
- **EmDash** has everything else: hours (Schedule), pages, blog, jobs, store info and photos of the
  place. Staff edit it at `/admin`, and edits go live without a rebuild.

They meet in two places in the admin. Flavors has an entry for each flavor in Square, which staff edit there or here
([how](#flavors-as-entries)); pages never read those entries. Menu wording lets the site call a Square item something
else.

## Commands

| Command                  | What it does                                                                            |
| ------------------------ | --------------------------------------------------------------------------------------- |
| `npm run dev`            | Local server with simulated D1/R2 (workerd)                                             |
| `npm test`               | The seed on EmDash's real tables, Square against a stand-in, schedule, cache            |
| `npm run typecheck`      | `astro check`                                                                           |
| `npm run format`         | Format everything with oxfmt, `.astro` files too (`format:check` only looks)            |
| `npm run lint`           | oxlint: scripts, components and the code in `.astro` files. `-- --fix` adds blank lines |
| `npm run build`          | Production Worker build into `.cloudflare/output/`                                      |
| `npm run preview`        | Serve the production build locally                                                      |
| `npm run deploy`         | Deploy production by hand, when GitHub can't (see The live site)                        |
| `npm run photos`         | Download the starting photos for a local copy (optional, needs a Cloudflare sign-in)    |
| `npm run preview:deploy` | Deploy the current branch as a Worker Preview with its own D1/R2 (see Previews)         |
| `npm run preview:delete` | Delete the current branch's preview and its D1/R2                                       |

### Run locally (fresh clone, macOS)

Requires Node 24.22 or later (`.nvmrc` pins 24; the `cf` CLI needs 24.22+) and npm. No Cloudflare account or login is needed.

```sh
git clone <repo-url> haywardsfamilyicecream && cd haywardsfamilyicecream
nvm install && nvm use            # reads .nvmrc (Node 24); or fnm use / volta
npm ci                             # exact versions from package-lock.json
cp .env.example .env
npx emdash secrets generate --write .env --force   # fills EMDASH_ENCRYPTION_KEY
# then set EMDASH_ADMIN_LOGIN_CLASSIC_SECRET in .env to the output of: openssl rand -base64 48
npm run dev                        # http://localhost:4321
```

Then open this URL once:

http://localhost:4321/_emdash/api/setup/dev-bypass?redirect=/

It applies `seed/seed.json`, adds the starting photos if they're here (below), creates a local `dev@emdash.local` admin and signs you in. The admin is at
http://localhost:4321/_emdash/admin. Later, to sign in again without re-seeding, use
http://localhost:4321/_emdash/api/auth/dev-bypass?redirect=/_emdash/admin. Both URLs only
exist in development. Deployed sites use email and password (see Sign-in).

The starting photos aren't in the repository. Without them the site works, but shows no photos. To have them,
sign in once with `npx cf auth login`, run `npm run photos` (it downloads them from production's bucket into
`seed/images`, which git ignores) and open the setup URL, again if you already have.

Everything runs locally:

- `astro dev` runs the Worker in workerd.
- D1, R2 and KV are emulated in `.cloudflare/state/`. `remoteBindings: false` is set in
  `astro.config.mjs`, and no binding in `cloudflare.config.ts` is marked remote.
- To start over with an empty database, stop the server, delete `.cloudflare/state/`, start again
  and open the setup URL.
- `.env`, `.cloudflare/`, `.emdash/` and `seed/images/` are git-ignored.

To try the production build locally: `npm run build`, then `npm run preview`.
The setup URL is disabled in that mode, so seed with `npm run dev` first. The admin's sign-in leads to the
live site there, because a production build has the live address in it.

## Sign-in

The admin is at `/admin`, which redirects to EmDash's fixed `/_emdash/admin`. `/login` leads to its
sign-in page. The admin's name, logo and hidden menu items are set in `astro.config.mjs`.

Staff sign in with an email and password, on EmDash's own sign-in page ("Sign in with email and
password"; passkeys and an emailed sign-in link work too). EmDash has no password login of its own, so the
[`emdash-admin-login-classic`](https://github.com/marks-zyz/emdash-admin-login-classic) package adds it:

- **Forgotten password:** "Forgot my password" on the sign-in page emails a link, good once, for 30 minutes.
- **Own password:** "My access" in the admin. Changing it doesn't sign out other devices; disabling the
  person in Users does.
- **Someone else's:** an admin can give a new temporary password in "Team access", or create an account with one.
- **Invites only:** an admin invites people from the Users screen, and EmDash emails the invite
  (see Email). "Accept and use a password" is on the page it opens. There is no sign-up page.
- **First admin of a new site:** create a passkey in the setup wizard, then add a password in "My access". The
  wizard shows "Sign in with email and password" as well, but nobody has a password yet, so it can't be used there.
- **The secret:** `EMDASH_ADMIN_LOGIN_CLASSIC_SECRET` (32 characters or more) goes into every password hash.
  Without it nobody can sign in with a password, and changing it means everyone sets a new one.
  Previews don't have the package or need the secret, as Access signs people in there.
- **The live address:** `EMDASH_SITE_URL` in `cloudflare.config.ts`, in production builds only. Links in email
  lead there, passkeys belong to it, and signing in from the `workers.dev` address continues on it.
- The package's version is pinned. Read its changes before updating it, as it handles passwords, and check that it
  accepts the EmDash version you're moving to.

Cloudflare Access (Zero Trust team `misty-night-ed60`) separately guards the `workers.dev`
address and previews, for developers only. The real domain has no Access in front of it.

Keep two people as admins, so one can reset the other's password, and don't use the stand's public
email address to sign in.

## Previews

Every branch other than `main` can have a Worker Preview with its own D1 database, R2 bucket
and KV namespace (sign-in sessions), named `haywardsfamilyicecream-com-<branch>`. A new one starts as a
copy of production, so the two can be compared, and then keeps its own edits:

- `npm run preview:deploy` creates them the first time, copies production's content and photos in, and
  runs `cf previews deploy`. Production is only read. Later runs keep the preview's content;
  `-- --fresh` throws its content and photos away and copies production again. The log says what it did.
- **What stays behind:** staff accounts, passwords, invites, sessions and tokens, who wrote or moved what,
  plugins' settings (the Square connection among them), the live site's address and the switch that lets a copy change
  Square. The menu and flavors last read from Square and the tub counts come along, because `preview.config.mjs` asks
  for them. `scripts/clone.mjs` lists the tables whose rows are copied; a new kind of content has to be added there, and
  anything not listed comes over empty.
- **What a branch adds:** on every deploy, content types and fields that are in the branch's seed and
  not in the preview are added, with the seed's values (`src/lib/new-fields.ts`). Nothing already there
  changes, so a field a branch renames, removes or defines differently has to be changed in the preview's admin.
- `npm run preview:delete` deletes the preview, its database, its bucket and its namespace.
- Preview URLs are `https://<branch>.previews.haywardsfamilyicecream.com` and
  `https://<branch>-haywardsfamilyicecream-com.tuckerwhitehouse.workers.dev`, both behind the
  same Access application (it lists `*.previews.haywardsfamilyicecream.com`). The custom domain
  is preview-only (`domains` in `cloudflare.config.ts`) and doesn't touch the live site's apex
  and `www` records. It was applied with `cf workers triggers deploy`, which sets routes and
  domains without uploading code; a full deploy applies it too. Previews send
  `X-Robots-Tag: noindex`.
- The admin needs no second login on previews: Access's signed token signs people in
  (`accessSignIn` in `astro.config.mjs`). New people become admins; existing accounts keep their
  role. Every page shows EmDash's Edit button, so there is no need to open the admin first.
  Production builds keep email and password.
- Credentials: `CLOUDFLARE_API_TOKEN` (needs D1 Edit and Workers R2 Storage Edit as well as
  the Workers permissions).
- `.github/workflows/previews.yml` runs `preview:deploy` on every push to a branch other than
  `main`, and `preview:delete` when a branch is deleted (GitHub only runs that from the default
  branch, so cleanup starts once the workflow is on `main`). It needs the
  `CLOUDFLARE_API_TOKEN` secret and the `CLOUDFLARE_ACCOUNT_ID` variable.
- Setup gets past Access with a service token (allowed by the previews' Access app, expires November 2027) in the `PREVIEW_ACCESS_CLIENT_ID` and `PREVIEW_ACCESS_CLIENT_SECRET` secrets.
- **Previews never reach Square.** A preview build has `src/square/stand-in.ts` in place of Square: a catalog in the
  preview's own database, which starts as the menu and flavors last read. Publishing a flavor changes that, and buttons
  beside each flavor pretend that someone changed it in Square. For the same with `npm run dev`, set
  `SQUARE_STAND_IN=1`.
- Previews send no email: `cloudflareEmail` and the `EMAIL` binding are production only.
- Previews don't inherit production's secrets. `EMDASH_ENCRYPTION_KEY` is set in the Worker's
  Previews Base config with
  `npx wrangler preview base-config secret put EMDASH_ENCRYPTION_KEY --worker-name haywardsfamilyicecream-com`,
  and every new preview starts with it. It should be a key of its own (`npx emdash secrets generate`),
  not production's.

### The same previews on the other EmDash sites

Pizza Academy and Magnusson Farm get copies of these files, unchanged. Change them here first, then copy them over:

- `scripts/preview.mjs`, `scripts/clone.mjs` and `src/lib/new-fields.ts`
- `tests/clone.test.mjs` and `tests/database.mjs`
- `.github/workflows/previews.yml`

Each site has the rest itself:

- **`preview.config.mjs`:** the Worker, production's database and bucket, and what to copy from plugins' storage. A
  site without plugins of its own leaves `pluginData` out, and nothing in that storage is copied.
- **`package.json`:** the `preview:deploy` and `preview:delete` scripts.
- **`cloudflare.config.ts`:** preview builds use `PREVIEW_D1_NAME`, `PREVIEW_D1_ID`, `PREVIEW_R2_BUCKET` and
  `PREVIEW_KV_ID`, as `previewResources` does here.
- **The middleware:** on previews, pass the answer to `onPreviewSetup`, as `src/middleware.ts` does. Without it the
  preview is made, but the workflow fails waiting for it.
- **Cloudflare Access** in front of the previews, signing people in (`accessSignIn` in `astro.config.mjs`).

Until a site has a token, and production is set up, the workflow says there is nothing to copy and passes.

## Email

The admin sends mail (invites) through Cloudflare's Email Service with EmDash's
`cloudflareEmail` plugin and the `EMAIL` binding. Mail comes from
`cms@mail.haywardsfamilyicecream.com`; replies go to the stand's Gmail. Sending is set up on
the `mail` subdomain only, so the main domain's mail records are untouched. Settings, Email
in the admin sends a test message.

## Plugins

`cloudflareEmail` comes with EmDash; "Hayward's admin" is `src/admin/`. The sandbox is on, so an
admin can install plugins from EmDash's registry; those run in their own isolates (the `LOADER`
binding, a Workers Paid feature).

EmDash indexes where media is used only while its Media screen is open, so `src/admin/shared.ts`
moves it along whenever someone opens the admin.

## Visitor numbers

Cloudflare Web Analytics counts them, with its automatic setup: Cloudflare adds its script to every page of the domain, so
the script isn't in this repository. It can't add it to a page sent with `Cache-Control: no-transform`, and a Content
Security Policy would have to allow `static.cloudflareinsights.com`.

The admin's dashboard shows them, through the Analytics plugin
([`@eisbachcode/emdash-plugin-analytics`](https://github.com/eisbachcode/emdash-plugin-analytics)). As published, it needs
an API token. `src/analytics` runs it unchanged but answers its queries from Cloudflare's
[Analytics SQL binding](https://developers.cloudflare.com/analytics/sql-api/workers-binding/), so there is no token. The
plugin is pinned: before a new version, check that `tests/analytics.test.mjs` passes and the numbers show on a preview.
Previews show the live site's numbers. `src/analytics/site.mjs` says which site to count, and is the only file there that
differs in Hayward's, Pizza Academy and Magnusson Farm.

## Content model (`seed/seed.json`)

| In the admin | Collection     | What it holds                                                        |
| ------------ | -------------- | -------------------------------------------------------------------- |
| Schedule     | `schedule`     | Periods: first day, hours, headline, banner, photos, which food menu |
| Menu wording | `menu_wording` | The site's own name and sizes for a Square item (optional)           |
| Flavors      | `flavors`      | An entry for each flavor in Square ([how](#flavors-as-entries))      |
| Store info   | `store`        | One entry: phone, email, address, notes, buttons, flavor headings    |
| Pages        | `site_pages`   | One per page; its slug is its address                                |
| Jobs         | `jobs`         | Positions on Join our team                                           |
| Blog         | `posts`        | Posts                                                                |

The seed is the only definition of these: there are no upgrades in code. After launch, a new field is
added under Content Types on the live site and to the seed, so new copies have it too. So is a new label, order or
folder, or a field taken out: a deploy changes none of them. Lists are edited with EmDash's
`@emdash-cms/plugin-field-kit`, as on Pizza Academy and Magnusson Farm.

`src/lib/first-run.ts` does the three things a seed can't: add the photos (`seed/photos.json`), fill in
the pages' SEO panels (`seed/seo.json`), and take out EmDash's stock categories and tags.

EmDash's own Menus hold the navigation (`primary`, which links to Pages: all of them are in the footer, and those ticked "Show in the top menu" in Pages are in the top menu too). Facebook and Instagram are Settings, Social links.

- **Pages:** every page has an entry, and its slug is its address (`home` is `/`). Unpublishing
  one takes the page down and out of the navigation. Home's headline comes from the Schedule.
- **Jobs:** the positions on `/jobs` (Join our team, linked from the footer), A to Z. "Hiring
  now" marks the ones open. No pay, ages or hours unless Hayward's gives them.
- **Schedule:** there is always a period, and it is the only source of the hours, the banner
  and the home page headline. A period runs until the next one starts, so there is no end
  date: a winter break lasts until staff schedule what comes after. Once a later open period has a
  date, a closed one names that day in place of its hours line, and of any sentence about
  reopening in its banner, unless staff wrote a day there themselves (`reopeningText`). The words
  around the day are Store info's ("Reopening {date}", "We reopen {date}."). `kind` sets the color,
  photos, Trees & wreaths link and home page button. Summer hours (until 9pm) are their own
  period with no first day yet, so it isn't on the calendar: staff give it one, then add a period back to 8pm when summer hours end.
  It is only on the live site and in previews: a seed can't hold a period without its first day.
- **Blog** (`posts`, `/blog` and `/blog/<slug>`): title, introduction, photo, text and sources (shown
  folded up at the end, like History's); the author is the
  post's EmDash byline (Jennifer on the first post), shown with the byline's avatar or, without one,
  its initial. Bylines (and their avatars) are under Bylines in the admin, and the editor's Bylines
  panel sets a post's author. The landing page's title and introduction are the Blog entry in Pages.
  Join our team and Blog are footer-only pages in Main navigation (see Pages, "Show in the top menu").
- Staff can preview another date with `?today=2026-12-01` or a period with `?period=trees` (or `summer`;
  a published period with no start date yet is shown as of today).
- **Tub counts** (Menu & flavors → Tub counts, `src/admin/tubs.ts`, `tub-flow.ts` and `tub-counts.tsx`):
  staff only, built around where a tub is: Hardening (just made) → Back freezer → Front freezer →
  Cabinets. The first three are counts; Cabinets is In or Out, one tub per flavor in its slot. On a
  wide screen (1024px and up) the page is one table of every flavor A–Z with a search box, "Made a
  batch" and the last 5 changes; clicking a row opens that flavor in a dialog with its next moves
  (To back, To front, Into cabinets or Swap tub, Used up) above all four values. On phones and
  tablets a switch picks Places or All flavors. Places has tabs for each place (with its tubs;
  Cabinets counts flavors in), each listing the flavors there with their one next move; a row
  stays, greyed, after its last tub leaves until you switch places or search. All flavors is a
  compact list of every flavor's counts. A flavor's sheet (a bottom sheet on phones, a dialog from
  768px) has the same moves plus every count. Every change shows Undo for 15 seconds, and repeating
  the same move adds up ("Moved 3 Chocolate to the front freezer") under one Undo. Counts live in
  the plugin's storage with a short change log. Each tap is one guarded update, so simultaneous
  taps can't go below zero, and a sheet only saves over the counts it opened with. The page looks
  again when a phone is picked back up, and says so when a change didn't save. Its frame is Kumo
  (EmDash's components); what's tapped at the freezer is its own. Counts never change the website.
- `src/admin/` is the "Hayward's admin" plugin: Tub counts and Square, what Flavors adds to
  EmDash's list and editor, the Square items field in Menu wording, and the sidebars everyone starts with (no ownership or URL panels).

### Managed in EmDash, not in code

Anything staff can manage in the admin lives there, not in this repository:

- **Redirects** are at `/admin/redirects`. The sidebar leaves them out, because EmDash adds the usual
  ones itself. The seed starts them with `/home` → `/`: EmDash
  gives the Home page the address `/home`, which its View link and the sitemap use. EmDash also
  adds one when a page's slug changes.
- **The sitemap** is EmDash's own (`/sitemap.xml`): published pages and posts, minus any marked
  "hide from search engines" in a page's SEO panel. `robots.txt` points to it.
- **Page text** is in each page's fields, not the templates: the Summary (the homepage's menu
  columns and the search-engine description; `{flavors}` is the number of ice cream flavors), the
  band at the bottom (headline, button, and the page it links to, picked from Pages), the Jobs page's "Want to work here?" (its Text:
  heading and first paragraph above the buttons, the rest below), and the Trees page's
  Introduction (before the season) and Text after the season. A band that links to an
  unpublished page, and the Trees page outside the season, use the Hours & directions page's band.
- **Site-wide notes** are in Store info: the allergy note on the menu pages (its opening question
  is bold), the line for an empty flavor list, the small headings on Hours & directions, the words on
  "Get directions", "Email us" and "Call for closing time", "Hiring now", the footer's "Hours & contact",
  an empty Blog's line, and what a break says about reopening. An empty one shows nothing.
- **The site's name** is Settings, Site title: page titles, the logo, the sign-in pages and the web
  manifest all read it. The error page (500) is static, so that it works without EmDash, and gives no name.
- **Page not found** is a page in Pages (address `not-found`, hidden from search engines and left
  out of the menus). Unpublished, the 404 still shows a plain "Page not found".
- **Small headings above a headline** (History, the Trees page between seasons) are each page's
  "Small heading above the headline"; an empty one shows nothing.
- **Photos** are in the Media library and each page's Photo and Photos fields (Home's Photos, the
  Trees gallery, a menu page's photo, History's postcard and its caption). A schedule period's Home
  page photos replace the Home page's while it's on (the tree lot's also show while closed just
  before it). Crops follow each photo's focal point. Each is sent as WebP at
  about the size it's shown. `seed/photos.json` lists the starting set, which setup adds to the library once. The files are only in production's bucket
  (`haywardsfamilyicecream-com`, uploaded 2026-12-25), not in this repository.
- **History's sources** are its Sources field.
- **Search engines:** each page's title, description, share image and "hide from search engines"
  come from its SEO panel, then its own text. Pages without either use Settings: the site tagline
  and the default share image. The business details for search engines (address, phone) come
  from Store info.
- **Trees & wreaths in the menu** (and its list of trees) shows in the schedule periods ticked
  "Show Trees & wreaths in the menu": the tree lot and the Thanksgiving closure before it.
- **Menu pages:** any page with a "Menu to show, from Square" lists that part of the menu, under the headings
  and in the order Square has, split into columns of about equal length. Add a part in Square, add a page here
  that picks it, and it's on the site and the home page. Flavors and Trees & wreaths have designs of their own.
- **Menus** drop a page while it's unpublished.
- **The menu in Square** is picked by each schedule period, from the website menus Square has.
- **The home page button** is each period's own text and link. Blank, there is no button.
- **The Flavors page** runs Sizes as a sentence under the heading, whatever Square calls that
  heading; the other menu items (cones, toppings) sit under the first type of flavor, and the
  remaining types go down the side. The homepage's flavor count is the first type's.

## Square

`src/square/` is everything about Square, and the only code that talks to it:

| File            | What it does                                                                |
| --------------- | --------------------------------------------------------------------------- |
| `api.ts`        | Square's API: tokens, reading, writing, connecting, the webhook's signature |
| `menus.ts`      | Square's categories and items → the site's pages. Nothing else in it        |
| `flavors.ts`    | Square's modifiers ↔ flavors, and the gate every write passes               |
| `snapshot.ts`   | The one stored copy, and replacing it                                       |
| `edit.ts`       | Saving a flavor, settling allergens                                         |
| `connection.ts` | The saved connection, and whether this copy may change Square               |
| `copy.ts`       | Flavors entries ↔ Square: what wins, and what may not be published          |
| `entries.ts`    | Writing those entries through EmDash                                        |
| `stand-in.ts`   | Square's place in previews. `stand-in-catalog.mjs` is also the tests'       |

- **The snapshot** is one record in the plugin's storage: the menus and every flavor. A reading
  replaces it only if it is complete and valid, the menus and the flavors each by themselves. If Square is
  down, or a page is missing or empty there, the last good one stays and Menu & flavors → Square says why.
  Until Square is first read, `seed/square.json` stands in, read from Square on 2026-12-24.
- **When it's read:** on Square's `catalog.version.updated` webhook (`/api/square-webhook`), once
  an hour at :17, on Check Square now, and after every change made here. If anything changed, the
  cached pages that show it are cleared.
- **The menus** are found by their layout, never by name or ID: any menu in Square whose parts ("Food & drinks") hold
  headings, and the headings items. The register's own menus have no headings, so they don't count. A period in
  Schedule picks a menu and a page in Pages picks a part, both from what Square has (`square-menu.tsx`), and keep
  Square's IDs, so renaming in Square is fine. A part the period's menu lacks comes from another menu:
  Trees & wreaths is only on the winter one. If a part some page shows goes missing in Square, the site keeps what it had
  until it's back, or someone accepts the change on that page. Names show in sentence case; the words that keep their
  capital are in Store info. Prices are never stored.
- **Menu wording** replaces an item's name and sizes where the site should say it differently. One can stand
  for several items (balsam's sizes) and several for one. When Square changes such an item, Menu & flavors → Square and
  the entry itself say so.
- **Flavors** are one modifier list called **Flavors**. Type, description, allergens and half gallons are
  custom attributes only this app can see; the photo is Square's own, and Unpublish is Square's
  "hidden online". The type is in the name in Square for anything but ice cream ("Vanilla (Vegan)"). A new type is a
  new heading in Store info. Flavors are never deleted from here: take one off the website, or delete it in Square.
- **Allergens** can't quietly disappear. The snapshot remembers every one ever listed. If one goes
  missing in Square, by mistake or because the flavor was deleted and made again, the site keeps it, and the flavor
  and the Square page say so until someone puts it back or says it was meant. None listed never means "free of".
  The site doesn't show allergens, half gallons or photos yet.
- **The gate:** permission to edit items covers the whole catalog, prices included, so
  `onlyFlavors` lets through only our list's flavors: name, our four attributes, hidden online, and photos
  the site uploaded. Everything else on a flavor goes back exactly as it came. Reads use a read-only token.
- **A flavor deleted in Square** takes our details with it there, and the Dashboard can't show them in the
  first place. The snapshot keeps it as it last was, off the site, and Publish puts it
  back until its entry is moved to Trash. Put back, it is a new modifier: tub counts start over, and a price or
  sold out set in Square isn't restored.
- **Changing Square is off on every copy**, the live site included, until an admin turns it on there in
  Menu & flavors → Square. They all share Hayward's one Square account.
- **Secrets** (the app's secret, the refresh token, the webhook key) are in `options`, encrypted with
  `EMDASH_ENCRYPTION_KEY`, and never go back to a browser. The refresh token doesn't expire.

### Flavors as entries

- **Pages read the snapshot, never the entries**, so a mistake in copying can't take a flavor or an allergen off the site.
- **Publish saves to Square first.** If Square refuses or doesn't answer, nothing is published and the editor says why.
  Save and autosave only keep a draft here. Unpublish hides the flavor online. Nothing is ever deleted in Square, so
  Trash refuses a flavor that is still there. Scheduling is off.
- **Square to here:** `copyFlavors` runs after every reading of Square and when the Flavors list opens, 20 flavors at a
  time and one copy at once. An entry finds its flavor by the link in the plugin's storage, or by name if it has none. A
  change missed at one reading is caught at the next, because the whole list is compared each time. A flavor EmDash
  won't take is named at the top of the list, and the others go on.
- **Changed on both sides:** what changed in Square wins, box by box; staff's other draft changes stay, and so
  does an allergen they ticked. The draft is kept aside until it's back in place, so a copy that stops half way loses nothing.
- **Allergens** only come off when someone unticks them in the entry. An old version or a list that lacks one is refused.
- **Turning it on for a site that's already live:** add the Flavors content type there as `seed/seed.json` has it (a
  deploy doesn't), then open Flavors once and wait for the first copy.

### Connecting

The live site is connected from its own admin, with the Square application "Hayward's Website":

1. Open Menu & flavors → Square. In Square's Developer Console (Production, OAuth), set the redirect URL to the
   address the page shows. The app holds only one, and it is only used while connecting, so changing it doesn't
   disconnect another copy.
2. Enter the application ID and secret, press Connect Square and approve.
3. Under Webhooks, Production, subscribe
   `https://haywardsfamilyicecream.com/api/square-webhook` to `catalog.version.updated` and save its
   signature key on the same page.

## Caching

Pages are cached at Cloudflare's edge until their content changes:

- `cloudflare.config.ts` turns on the Workers cache, which sits in front of the Worker:
  `cache: { enabled: true }`.
- `astro.config.mjs` sets `cache: { provider: cacheCloudflare() }` from
  `@astrojs/cloudflare/cache`.
- Every content page is tagged with all the collections it can show (`CONTENT_TAGS` in
  `src/lib/cache.ts`). The provider turns those into `Cache-Tag` and `Cloudflare-CDN-Cache-Control`.
- When an entry is saved, published, unpublished, deleted or restored in the admin, EmDash's
  write route calls `cache.invalidate({ tags: [collection, entryId] })`. That purges every
  cached page that read the entry or its collection. No rebuild and no fixed delay.
- Cloudflare keeps a cache for each way into the Worker, so a purge from the cron would miss the pages
  visitors get. `src/worker.ts` therefore has the cron ask the Worker itself to purge, both for entries
  published on a schedule and for the hourly check of Square.
- The edge TTL (`maxAge`) is the number of seconds left until the next midnight in
  America/New_York, when hours and schedule periods can change. The calculation is DST-aware.
- Browsers get `Cache-Control: public, max-age=0, must-revalidate`, so they always ask the
  edge and see a purge immediately.
- Other routes declare no cache intent, so the adapter marks them
  `Cloudflare-CDN-Cache-Control: no-store`. This covers the 404 page, sitemaps,
  `/_emdash/*` and the admin.
- Editors are never served a cached page: EmDash marks responses that carry the editor
  toolbar `private, no-store`, and they skip the route cache.

Limits:

- `astro dev` uses a no-op route cache. When `Astro.cache.enabled` is false, the page falls
  back to `Cache-Control: public, max-age=60, s-maxage=300`.
- `npm run preview` cannot test the edge behaviour. Local workerd does not run the Workers
  cache layer, and its `cloudflare:workers` `cache` has no `purge()`. A publish there logs
  `[cache] Failed to invalidate ... cache.purge is not a function`. EmDash catches this, so
  the write still succeeds.
- Purge on publish was checked on the deployed Worker on 2026-11-23: a cached homepage went
  from HIT to MISS with the new banner within a second of publishing, then back to HIT.
- Only signed-out visits fill the cache; signed-in responses are `no-store`. Once the page is
  cached, signed-in visits get the cached copy too, which is why `toolbar: "client"` is set.
- A version address (`<version>-haywardsfamilyicecream-com...workers.dev`) has its own cache,
  which publishing in production does not purge, and its requests don't show in the logs.
- The adapter ignores the result of a purge, so a refused one (over the rate limit) is silent.

## The live site

Launched December 25, 2026. `haywardsfamilyicecream.com` is a custom domain of the Worker
`haywardsfamilyicecream-com`; a Cloudflare Page Rule redirects `www` to it.

- **Deploy:** merge to `main`. `.github/workflows/deploy.yml` runs the checks, then deploys if they pass, one
  deploy at a time. It uses the previews' `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Adding or changing a
  domain in `cloudflare.config.ts` also needs Workers Routes Edit for its zone on that token.
- **A new secret:** set it on the Worker before merging the code that lists it in `cloudflare.config.ts`
  (`npx cf workers secrets update <NAME> --worker haywardsfamilyicecream-com`). Deploys keep the secrets that are
  set, and a deploy that finds one missing fails and leaves the live site as it was.
- **When a deploy fails:** the live site stays as it was, unless the log says "Trigger configuration was only
  partially updated": then the new code is live, and only a domain or the schedule wasn't applied. Fix the cause and
  re-run the failed job. It also refuses to overwrite settings changed in Cloudflare's dashboard: put the change in
  `cloudflare.config.ts`, or overwrite it with `npm run deploy -- --force` from `main`.
- **Undo a deploy:** pick an earlier version under the Worker's Deployments in Cloudflare (those from GitHub
  name their commit), which takes effect at once. Then revert the pull request on GitHub, or the next merge brings
  the change back. Neither undoes changes to content.
- **By hand:** `npm run deploy` from an up-to-date `main` (it refuses anything else), if GitHub is down.
- **The old site:** the Pages project `haywardsfamilyicecream-com` keeps the last Gatsby build, with
  automatic builds off. To go back to it, remove the domain from the Worker, add it to the Pages project,
  and point the domain's CNAME at `haywardsfamilyicecream-com.pages.dev`.
- **Photos:** production's bucket has the only copy. EmDash's backups (Settings → Backups) don't hold
  photo files, so keep one somewhere else too.

Left to do after launch:

1. In Google Search Console, submit `https://haywardsfamilyicecream.com/sitemap.xml` in place of
   Gatsby's `/sitemap-index.xml`.
2. See Square's webhook arrive (Connecting): rename a flavor in Square and see it change on the site.

## Guardrails

`public/` holds static assets only. `tests/public.test.mjs` fails if `public/index.html` or
any `public/*.js` exists, because Workers would serve those ahead of the Astro routes.
Never commit `.env`, `.cloudflare/`, `.emdash/`, `dist/` or `node_modules/`.
