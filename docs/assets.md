# Image provenance

No generated photography is used in the implemented website.

The photos below are the starting set (`seed/photos.json` has each one's name in the bucket). The files are in production's R2 bucket and the Media library, not in this repository.

| File                                                                              | Source                                                                                                                                     | Use                                                                                       |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `public/brand/logo.webp` (lossless), `docs/brand/logo.svg`, `docs/brand/icon.png` | Existing website repository                                                                                                                | Authentic Milford branding                                                                |
| `sundae.jpg`                                                                      | Existing repository, gallery image 02                                                                                                      | Home product photo                                                                        |
| `scoops-caramel.jpg`                                                              | Existing repository, gallery image 06                                                                                                      | Home photo                                                                                |
| `two-cups.jpg`                                                                    | Existing repository, gallery image 07                                                                                                      | Flavors photo                                                                             |
| `two-scoops.jpg`                                                                  | Existing repository, gallery image 03                                                                                                      | Sundaes & frappes photo                                                                   |
| `jennifer.jpg`                                                                    | Uploaded to the redesign preview's Media library                                                                                           | Jennifer Robinson's photo, on the blog                                                    |
| `milford-stand.jpg`                                                               | Hayward's own Facebook cover photo, posted September 1, 2022 (1334 × 890). Taken by the family; use confirmed by Tucker, December 25, 2026 | Join our team, History, and the share image for Hours & directions and the site's default |

The archival postcard is linked as evidence only, not reproduced.

## Favicons and manifest

`public/favicon.ico`, `public/apple-touch-icon.png` and `public/brand/icons/*` are generated from `docs/brand/icon.png` (64 × 92), padded to square on the paper colour. The 512 px sizes are upscaled and slightly soft; replace them if the owner supplies a vector or high-resolution cone mark. The old Gatsby build output (`*.LICENSE.txt`, webpack stats, `_redirects`, `icons/`) was removed; `tests/public.test.mjs` fails if `public/index.html` or `public/*.js` reappears.

## Tree-lot photos

From the family's shared iCloud album "Haywards Tree Season" (2015–2022, Milford stand only), downloaded at the album's 2048px size and cropped. Album positions (oldest first) in brackets.

| File                                                  | Use                                                                                                                                                  |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `trees-stand-dusk.jpg` (1800 × 1037) [#89, Dec 2016]  | Tree-lot home hero. Cropped to drop the parking lot and a person at the right edge; the delivery truck behind reads "Since 1940", tiny at this size. |
| `trees-single.jpg` (1350 × 1800) [#36, Dec 2015]      | Tree-lot home secondary photo                                                                                                                        |
| `trees-on-racks.jpg` (1760 × 1420) [#229, Nov 2022]   | `/trees` lead and share image. Cropped to drop two small tree tags.                                                                                  |
| `trees-netted.jpg` (1350 × 1800) [#107, Nov 2017]     | `/trees` photo row                                                                                                                                   |
| `trees-snowmen.jpg` (1800 × 1486) [#155, Nov 2017]    | `/trees` photo row                                                                                                                                   |
| `trees-porch.jpg` (1350 × 1800) [#206, Dec 2019]      | `/trees` photo row. The green lattice sign reads "Christmas", no price.                                                                              |
| `trees-wreaths-dusk.jpg` (1010 × 640) [#10, Nov 2015] | `/trees` photo row. The album only keeps 1136 × 640; cropped to drop a newspaper box.                                                                |
| `trees-bows.jpg` (1536 × 1800) [#208, Nov 2020]       | `/trees` photo row                                                                                                                                   |
| `trees-pinecone.jpg` (1800 × 1200) [#211, Jan 2021]   | `/trees` photo row. The white tips look painted, not snow; taken after the season, place unknown, so nothing claims it is at the stand.              |

Photos, alt text and captions are managed in the admin (Media library and each page's Photo and Photos fields). The starting set is `seed/photos.json`; see README, "Managed in EmDash, not in code".

Flavors in the scoop photos are not identified anywhere, so captions and alt text describe what is visible. EmDash makes the smaller sizes.
