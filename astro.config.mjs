import cloudflare from "@astrojs/cloudflare";
import { cacheCloudflare } from "@astrojs/cloudflare/cache";
import react from "@astrojs/react";
import { access, d1, r2, sandbox } from "@emdash-cms/cloudflare";
import { cloudflareEmail } from "@emdash-cms/cloudflare/plugins";
import { fieldKitPlugin } from "@emdash-cms/plugin-field-kit";
import { defineConfig } from "astro/config";
import emdash from "emdash/astro";
import { passwordAuth, passwordPlugin } from "emdash-admin-login-classic";
import { analytics } from "./src/analytics/index.mjs";
import { haywardsAdmin } from "./src/admin/index.mjs";

// Preview builds only (scripts/preview.mjs sets PREVIEW_D1_NAME): whoever Cloudflare Access
// let in is signed in to the admin, with no second login. EmDash checks Access's signed token.
// Production has no Access in front of it and keeps email and password.
const isPreview = !!process.env.PREVIEW_D1_NAME;

// Previews change a stand-in for Square kept in their own database, never Square (src/square/stand-in.ts).
const squareStandIn = isPreview || !!process.env.SQUARE_STAND_IN;

const accessSignIn = {
  auth: access({
    teamDomain: "misty-night-ed60.cloudflareaccess.com",
    // The Access application's audience tag: an identifier, not a secret.
    audience: "7678baa0377ee0d5e4217e11a9c8dd2f24fdc3c801225f78df09028f85b38207",
    // Admin. Accounts that already exist keep their role and name.
    defaultRole: 50,
    syncName: false,
  }),
};

export default defineConfig({
  site: "https://haywardsfamilyicecream.com",
  output: "server",
  // The old site's home page also answered at these. Cloudflare sends them on by itself, before the Worker.
  redirects: { "/index": "/", "/index.html": "/" },
  // remoteBindings: false keeps `astro dev` on local D1/R2/KV emulation in .wrangler/state.
  adapter: cloudflare({ inspectorPort: false, remoteBindings: false }),
  // Route caching on the Workers cache; EmDash purges by tag on publish.
  // A no-op in `astro dev`.
  cache: { provider: cacheCloudflare() },
  image: {
    layout: "constrained",
    responsiveStyles: true,
  },
  integrations: [
    react(),
    emdash({
      database: d1({ binding: "DB", session: "auto", coalesce: true }),
      storage: r2({ binding: "MEDIA" }),
      // Cloudflare resizes photos up to 20 MB. A bigger one would reach visitors at full size.
      maxUploadSize: 20_000_000,
      // Staff sign in with email and password (README, Sign-in). Access does it on previews.
      authProviders: isPreview ? [] : [passwordAuth()],
      // Plugins installed from EmDash's registry run sandboxed, apart from the site.
      sandboxRunner: sandbox(),
      plugins: [
        // mail.haywardsfamilyicecream.com is set up in Cloudflare's Email Service.
        // Production only: a preview never sends real email.
        ...(isPreview
          ? []
          : [
              cloudflareEmail({
                from: { email: "cms@mail.haywardsfamilyicecream.com", name: "Hayward's website" },
                replyTo: "haywardsofmilford@gmail.com",
              }),
              // "My access" and "Team access" in the admin.
              passwordPlugin(),
            ]),
        // Lists as tags or rows, in place of one entry to a line.
        fieldKitPlugin(),
        // Visitor numbers on the dashboard, from Cloudflare Web Analytics.
        analytics,
        haywardsAdmin(),
      ],
      ...(isPreview ? accessSignIn : {}),
      // Same public HTML for everyone, so staff share the cached page. The default
      // injects the toolbar on the server, and it comes and goes with the cache.
      toolbar: "client",
      admin: {
        siteName: "Hayward's",
        logo: "/brand/icons/icon-192.png",
        favicon: "/brand/icons/favicon-32.png",
        // Features this site doesn't use. Their pages stay reachable by URL.
        hiddenNavItems: ["calendar", "comments", "redirects", "widgets", "sections", "import"],
      },
    }),
  ],
  devToolbar: { enabled: false },
  vite: {
    define: {
      __ACCESS_SIGN_IN__: JSON.stringify(isPreview),
      __SQUARE_STAND_IN__: JSON.stringify(squareStandIn),
    },
    server: { allowedHosts: ["terminal.local"], strictPort: true },
  },
});
