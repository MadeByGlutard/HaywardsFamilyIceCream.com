/// <reference types="astro/client" />

/** Preview builds, where Cloudflare Access signs people in (astro.config.mjs). */
declare const __ACCESS_SIGN_IN__: boolean;

/** Builds that change a stand-in for Square and never Square itself (astro.config.mjs). Missing in tests. */
declare const __SQUARE_STAND_IN__: boolean | undefined;
