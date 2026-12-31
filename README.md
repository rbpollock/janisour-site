# Janisour — photographs

A gallery site for **Janis** (janisour33), fine-art NFT photographer on
[objkt.com](https://objkt.com/@janisour33/created) and
[transient.xyz](https://www.transient.xyz/@Janisour33/created).

The design follows [prspx.nothuman.be](https://prspx.nothuman.be/): a
full-viewport wall of cells with no page scroll on desktop, tiny uppercase
letterspaced UI, black panels, an elastic spring-recomposed layout, and a
single click away from every artwork's details, checkout and print options.

**What's in the box**

- **Full collection, both platforms** — 431 works (429 objkt.com on Tezos,
  2 transient.xyz on Ethereum), catalogued from the live indexers with every
  image mirrored locally (thumb + 1600 px detail, WebP) and all 18 video works
  mirrored as web-friendly H.264 mp4 (16 files, deduped by IPFS CID, 32 MB).
  Videos autoplay muted in the opened work (with a Sound on/off toggle) and
  play with controls in the mobile detail sheet.
- **Elastic wall** — all works in one no-scroll grid; open a work to see it at
  full aspect with the wall recomposing around it; `←` / `→` to step through;
  `Esc` to close; `/` or `S` for the Index.
- **Index & filters** — search, platform chips, for-sale toggle, sort, and all
  29 collections with counts that recalculate immediately for the active
  platform / for-sale / search filters (toggling “For sale only” turns the
  list from 431 → 237 right away). Each state is deep-linkable
  (`?c=step&platform=objkt&sale=1&q=...&sort=...&work=objkt-...`).
- **Detail view** — created date, editions, owners, token, description,
  creator/collaborator, original platform link, plus checkout & print.
- **Tezos wallet + objkt order book** — Beacon (Temple, Kukai, Umami, Plenty…)
  via Taquito; calls `fulfill_ask` on the right objkt marketplace contract
  (all four versions in the catalogue are handled). Two-step confirm:
  arm → confirm in wallet → tx link on tzkt.
- **Ethereum wallet** — injected wallet (MetaMask…) connect is wired via
  ethers v6; transient.xyz checkout is handed off to their site for now (their
  order book integration is the planned next step).
- **Print orders** — a complete print dialog (size, paper, quantity, country,
  live quote, delivery form). Ships with a Prodigi adapter
  (`PRINT_PROVIDER=prodigi`) and falls back to recording a "studio request"
  locally when no lab is connected.
- **About view** — separate About tile that opens a typographic black panel,
  plus **`/admin` content management**: edit About (identity, paragraphs,
  links), organise collections (order, rename, hide, default filter), review
  print requests, and re-scan the catalogue.
- **Wallet-gated Admin shortcut** — connecting a wallet on the editor
  allowlist (`data/admins.json`, extensible with `ADMIN_TEZ` / `ADMIN_EVM`)
  reveals an **Admin** button in the top bar that links to `/admin`.

## Quick start (local)

```bash
cd /home/service/janisour-site
python3 server.py          # http://127.0.0.1:8771  (admin at /admin)
```

Only Python 3 stdlib is needed to run the site; `scripts/catalog.py` also uses
Pillow (`PIL`) and the `curl` binary. No API keys are required.

## Catalogue pipeline

`scripts/catalog.py` builds `data/catalog.json`:

- **objkt.com** → `https://data.objkt.com/v3/graphql` (Hasura): every token
  where Janis's address `tz1gDzSR3djNf3fqZQ55Hp6BZUtvijoMfjU1` is a creator
  (including 37 collaborations), with active listings, holders (owner count),
  collection name, mime, timestamps.
- **transient.xyz** → `https://api.transient.xyz/v1/catalog/nfts?user_id=36249`
  plus token metadata on IPFS (description, dimensions); auction listings
  (reserve / buy-now in wei).
- **Images** → mirrored to `data/art/<uid>.webp` (≤1600 px) and
  `data/art/t/<uid>.webp` (≤480 px) through an IPFS gateway fallback chain
  (`ipfs.transientusercontent.xyz`, `ipfs.filebase.io`,
  `gateway.pinata.cloud`, `w3s.link`, `ipfs.io`, `dweb.link`). The wall never
  depends on a live gateway.
- **Videos** → each `video/*` work's `artifact_uri` is fetched and transcoded
  with ffmpeg to H.264/AAC mp4 (≤1280 px, CRF 26, `+faststart`) into
  `data/art/v/<cid>.mp4`; duplicates sharing a CID are stored once. Entries
  get a `video: {src, mime, bytes}` field used by the detail view.
- Re-running is incremental and idempotent: existing images and videos are
  reused, only new ones are fetched. Run it from the CLI or press **Re-scan
  catalogue** on the admin's Catalogue tab (spawns the script in the
  background).

```bash
python3 scripts/catalog.py                # fetch + mirror images & videos + rebuild
python3 scripts/catalog.py --skip-images  # rebuild metadata only (reuse images)
python3 scripts/catalog.py --skip-videos  # skip video download/transcode
python3 scripts/catalog.py --refresh-videos
```

## Wallets & objkt checkout

`vendor/janis-wallet.js` is an esbuild bundle of
`@taquito/taquito`, `@taquito/beacon-wallet`, `@airgap/beacon-sdk` and
`ethers` (source in `wallet/src/index.js`). It is ~3.5 MB and lazy-loaded the
first time someone touches the wallet UI, exposing `window.JanisWallet`:
`connectTezos`, `disconnectTezos`, `buyObjkt`, `connectEvm`, `disconnectEvm`,
`restore`, `getState`, `onChange`.

Rebuild after changing the source:

```bash
cd wallet && npm install && npm run build
node verify-buy.mjs     # dry-run encodes fulfill_ask for all 4 marketplaces
```

`verify-buy.mjs` prepares (without sending) a `fulfill_ask` transfer for one
real ask on each marketplace contract and prints the Michelson parameter — a
cheap regression check when contracts or Taquito change. **Note:** Taquito 25
removed `contract.methods`; the bridge uses `contract.methodsObject`.

Wallet bundle gotchas:

- **Node globals.** Beacon / matrix-js-sdk reference `Buffer` and `process`.
  `wallet/src/index.js` installs `buffer` + `process` shims at the top of the
  entry module (plain imports in a separate side-effect module get dropped by
  esbuild). Without them `connectTezos()` hangs with no UI and logs
  `ReferenceError: Buffer is not defined` to the console.
- **Cache busting.** `/vendor/janis-wallet.js` is served with `max-age=86400`
  and `app.js` loads it as `/vendor/janis-wallet.js?v=N` — bump `N` whenever
  the bundle is rebuilt, otherwise returning visitors keep the old bundle.
- **Crypto shim.** `@airgap/beacon-ui` pulls in Node's `crypto` module. The build aliases it to `wallet/src/crypto-shim.js` (`--alias:crypto=./src/crypto-shim.js`) — an empty browser shim; browser paths use `globalThis.crypto`. Do **not** use `--external:crypto`: esbuild leaves a dynamic `require("crypto")` that throws `Dynamic require of "crypto" is not supported` at startup, so `window.JanisWallet` never loads and the site shows “wallet bundle missing”.
- **Mobile / WalletConnect.** Without a Reown project id Beacon uses its
  built-in demo project id (works for testing, but logs a ToS warning and
  WalletConnect pairing may be rate-limited). Set
  `window.JANIS_WALLETCONNECT_PROJECT_ID = "…"` in `page.html` before
  `app.js` and the bundle passes `walletConnectOptions: { projectId }` to
  BeaconWallet. Extension + Matrix wallets (Kukai web, Umami web) work without it.

| Marketplace contract | Version | `fulfill_ask` shape |
| --- | --- | --- |
| `KT1SwbTqhSKF6Pdokiu1K4Fpi17ahPPzmt1X` | current objkt marketplace | `{ask_id, amount:1, proxy_for:null, condition_extra:null, referrers:map}` |
| `KT1Xjap1TwmDR1d8yEd8ErkraAj2mbdMrPZY` | objkt marketplace | same |
| `KT1CePTyk6fk4cFr6fasY5YXPGks6ttjSLp4` | objkt marketplace v3 | same |
| `KT1WvzYHCNBvDSdwafTHv7nJ1dWmZ8GCYuuC` | objkt marketplace v2 | `{ask_id, proxy:null}` |

The ask id is the listing's `bigmap_key` in objkt's indexer (checked against
the `asks` bigmap on TzKT). Purchases send `price_mutez` in mutez
(`mutez: true`).

**Tezos flow:** *Connect Tezos wallet & buy* → Beacon permission modal →
button becomes *Confirm purchase · N XTZ* → Taquito sends the transaction →
status line links to `https://tzkt.io/<hash>`.

**Ethereum flow:** wallet menu → *Connect Ethereum wallet* → injected
provider connected (address shown, disconnect available). Buying on
transient.xyz currently opens their listing page.

## Prints (global print-on-demand)

- Product sheet: `data/print_products.json` — 4 sizes, 3 papers, 6 shipping
  zones, Prodigi SKUs per size/paper, and the production note shown in the
  dialog.
- `GET /api/print/options`, `POST /api/print/quote`, `POST /api/print/order`
  (server recomputes the price; client totals are never trusted).
- **Studio mode (default):** order is validated and saved and the customer
  gets a reference like `JP-20261229-0CJQ4`; the UI copy is explicit that no
  payment was taken because no lab is connected yet. Storage: when Storyblok
  is configured, orders are appended to the **draft** story `print-orders`
  (content type `print_orders`, field `orders_json`) via the Management API —
  kept unpublished because it holds customer names/emails/addresses, so it is
  never served by the public Content API. Without Storyblok (local dev) they
  go to `data/print_orders.json` (`/tmp` fallback on Vercel, ephemeral).
  `GET /api/print/orders` returns the latest 50 orders, and **requires an admin
  session cookie** when backed by Storyblok.
- **Live Prodigi mode:** set
  - `PRINT_PROVIDER=prodigi`
  - `PRODIGI_API_KEY=...`
  - `PUBLIC_BASE_URL=https://your-domain.tld` (so Prodigi can fetch the
    artwork print file from `data/art/...`)

  Orders are posted to `https://api.prodigi.com/v4.0/orders` with the
  configured SKU and recipient address; the Prodigi order id is stored on the
  order record and shown to the customer. Verify the SKUs in your Prodigi
  dashboard and adjust `prodigi_sku` in `data/print_products.json`.

Recent orders are visible in `/admin` → **Print** (sign in with an admin
wallet first; the list is read server-side with the Management API token).

## Content management — Storyblok

Editorial content lives in Storyblok space **297555447568250**; the site reads
it through the Storyblok Content API.

- **Story `about`** (content type `about`) → About panel: `title`, `name`,
  `handle`, `tagline`, `paragraphs` (blank line between paragraphs), `links`
  (bloks of `social_link` with `label` + `url`), `contact`, `footer`.
- **Story `organisation`** (content type `organisation`) → editorial overrides:
  `collection_order` (one collection slug per line), `collection_renames`
  (`slug | Display name` per line), `hidden_collections` (one slug per line),
  `default_platform` (`all` / `objkt` / `transient`), `default_collection`
  (slug or `all`), `default_sort` (`newest` / `oldest` / `az` / `price_asc` /
  `price_desc`), `default_sale` (boolean), `hidden_works` (one work uid per
  line — managed from the detail view’s **Hide from site** link, which is
  shown only to a signed-in admin and asks for confirmation), and the admin
  wallet list `admin_tezos` / `admin_ethereum` (one address per line).
  Applied server-side in `gallery_core.get_catalog()` /
  `get_admin_config()`; hidden works are dropped from the catalogue, counts,
  quotes/orders and share meta.
- **Hiding / restoring works:** `POST /api/organization` with
  `{"action":"hide_work","uid":"…"}` or `{"action":"unhide_work","uid":"…"}`
  (admin session required) updates `hidden_works` in the `organisation`
  story. Hidden works are listed in `/admin` → **Organisation** → *Hidden
  works* with a **Show again** button.
- **Print orders story:** `print-orders` (content type `print_orders`,
  `orders_json` textarea holding the order array). Created automatically on
  the first order (or by `scripts/storyblok_setup.py`); leave it unpublished.
- **Highlights / awards / accomplishments** live in the `organisation`
  story as `highlights` — an ordered list of `highlight` bloks with `slug`,
  `title`, `date`, `short`, `description`, `photos` (`url | caption` per
  line), `videos` (`url | caption` per line — MP4/WebM rendered with
  `<video controls playsinline>`), `quotes` (`quote | attribution` per line)
  and `links` (`label | url` per line). The normalised list is exposed to the site as
  `meta.organization.highlights`. Managed in `/admin` → **Highlights** (add,
  edit, reorder, remove, upload or paste photos; saving writes the bloks to
  Storyblok). Photo upload goes through `POST /api/organization` with
  `{"action":"upload_asset","filename":"…","data_url":"data:image/…;base64,…"}`
  (admin session; server compresses photos client-side to ≤1800 px JPEG,
  also accepts an MP4 data URL up to ~3 MB, signs a Storyblok asset upload and
  returns `{url}`; larger videos can be pasted as hosted URLs in the editor).
- **Highlights on the site:** `/highlights` is a top-level page (linked from
  the gallery nav) listing every highlight; clicking a card opens the
  highlight detail sheet (`?highlight=<slug>` deep links work on both pages).
  On the gallery wall a bright `#e8ff3a` block appears after ~30 s of
  inactivity and takes a generous multi-cell rectangle in the grid (found by
  searching for a uniform grid `C×R = n + blockSlots` so the rectangle aligns
  exactly; typically ~7×4–5 cells on desktop, 2×2 cells on mobile placed near
  the vertical middle of the currently visible viewport using `visualViewport`
  — with a scroll nudge safety net if it ever lands outside) — the works
  around it slide aside once to make room and close back up when it leaves. It stays ~20 s (paused while hovered, kept
  on click) in that spot, then disappears; the next appearance rotates to the
  next highlight in order and picks a different section of the grid. Clicking
  it opens the same detail sheet.
- The artwork catalogue itself is not in Storyblok — `data/catalog.json` is
  generated from objkt.com + transient.xyz by `scripts/catalog.py`.

**Setup (once):** create a personal access token in Storyblok (My account →
Personal access tokens) with access to the space, then:

```bash
cd /home/service/janisour-site
STORYBLOK_PERSONAL_TOKEN=sbp_… python3 scripts/storyblok_setup.py
```

The script creates the `social_link`, `about`, `organisation`, `highlight` and `print_orders` content types,
seeds and publishes both stories from `data/about.json` / `data/organization.json`,
finds the space's public token, and writes `.env.local` with `STORYBLOK_TOKEN`
+ `STORYBLOK_SPACE_ID`. Re-running is idempotent; `--reset` reseeds existing
stories.

**Runtime env vars:** `STORYBLOK_TOKEN` (public Content API token), optional
`STORYBLOK_SPACE_ID` (`297555447568250`), `STORYBLOK_ABOUT_SLUG` (`about`),
`STORYBLOK_ORG_SLUG` (`organisation`), `STORYBLOK_REGION` (`api` | `us` | `eu`),
`STORYBLOK_VERSION` (`published`), `STORYBLOK_CACHE_TTL` (seconds, default 60).
With a token set, publishing a story in Storyblok updates the site within the
cache TTL — no redeploy. Without `STORYBLOK_TOKEN`, the local dev server can
still edit `data/about.json` / `data/organization.json` through `/admin`, and a
hosted build without a token serves the bundled JSON read-only.

**Admin button when a wallet connects.** `/api/admin/config` publishes the
editor allowlist, merged from three sources: the Storyblok `organisation`
story fields `admin_tezos` / `admin_ethereum` (one address per line — this is
how an admin adds or removes other admins: edit the story in Storyblok and
publish), `data/admins.json`, and comma-separated `ADMIN_TEZ` / `ADMIN_EVM`
env vars. On the wall, after any wallet connection the client compares the
connected Tezos (`tz…`) and EVM (`0x…`) addresses against that list and
reveals an **Admin** link in the top bar only for matches; it hides again on
disconnect. The allowlist currently includes Janis's Tezos address and the two
additional admin wallets (`tz1a8GUTsC9SiwdRMRiDfUYJaSv4zTbwS7YW`,
`tz1PzkXcRZFnCpDCBGpvhjUSR5esmEVu85CL`). When
Storyblok is connected, `/admin` also supports **inline editing** (below);
Print requests and the Catalogue tab remain available as before.

**Inline editing from `/admin` (Storyblok Management API + wallet-signed login).**
Set `STORYBLOK_PERSONAL_TOKEN` (a Storyblok personal access token for space
`297555447568250`) and `ADMIN_SECRET` (random 32+ byte string used to sign
challenges and the session cookie) in the environment. With both set,
`/api/admin/config` reports `editing: true`: `/admin` shows a sign-in card where
an allowlisted admin wallet connects (Beacon) and signs a one-time TZIP-10
message (free — not a transaction). The server verifies the signature against
the on-chain public key (`tz1` / ed25519 supported; pure-Python verifier, no
dependencies) and sets an HMAC-signed HttpOnly `janis_admin` cookie (12 h).
Signed-in admins can then:

- edit **About** (title, name, handle, tagline, paragraphs, links, contact,
  footer) — `POST /api/about` writes the `about` story and publishes it;
- edit **Organisation** (collection order, renames, hidden collections,
  default filter, and the **admin wallet lists**) — `POST /api/organization`
  writes the `organisation` story and publishes it. This is how an admin adds
  other admins from the page itself.

Writes are refused (401) without a valid admin session cookie, and any cached
Storyblok content in the function instance is refreshed immediately so the
response and subsequent `/api/*` reads show the new content; other instances
pick it up via the 60 s CDN cache. Local dev without Storyblok tokens keeps
editing `data/*.json` directly. Login endpoints: `POST /api/admin/nonce`
(address → challenge + TZIP-10 payload), `POST /api/admin/session` (verify
signature, set cookie), `POST /api/admin/logout`.

## Social share cards

- `og.jpg` (1200×630) is the default site preview; `data/og/<uid>.jpg` is a per-work
  1200×630 JPEG card (blurred artwork backdrop + sharp artwork + title /
  collection · platform caption, generated with PIL/Lato by
  `python3 scripts/og_images.py`; add `--force` to regenerate, also rewrites
  `og.jpg`). Re-run it after `scripts/catalog.py` finds new works.
- `GET /` is rewritten to the Python function `api/page.py`, which injects
  per-request Open Graph / Twitter / JSON-LD metadata into `page.html` (the page template, served at `/`)
  between the `<!-- share:start -->` / `<!-- share:end -->` markers:
  home meta for `/`, and for `/?work=<uid>` the work's title, description,
  canonical URL and its card `data/og/<uid>.jpg` (`og:type article` +
  schema.org `VisualArtwork`). Social crawlers don't run JS, so this is what
  makes individual-piece links preview properly; `app.js` also keeps
  `document.title` and the og/twitter tags in sync when a work is opened or
  closed in the browser. `SITE_URL` env can override the default
  `https://www.janisour.com` origin used for absolute URLs.
- The static `page.html` carries default home meta inside the markers, and
  `/` has no static `index.html`, so every request to `/` (crawlers included)
  hits `api/page.py` via the rewrite.

## API reference

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/catalog` | catalogue + organisation (collections ordered/renamed/hidden) |
| GET | `/api/about` | About content (Storyblok or local) |
| POST | `/api/about` | save About (local JSON, or Storyblok story + publish when admin-signed-in) |
| GET/POST | `/api/organization` | read / save organisation overrides & admin wallets (local or Storyblok + publish) |
| GET | `/api/admin/config` | editor wallet allowlist, content source and admin session state |
| POST | `/api/admin/nonce` | start wallet login: `{address}` → `{challenge,payload,message}` |
| POST | `/api/admin/session` | verify signed challenge → set `janis_admin` cookie |
| POST | `/api/admin/logout` | clear the admin cookie |
| GET | `/api/print/options` | sizes, papers, countries, note |
| POST | `/api/print/quote` | `{uid,size,paper,qty,country}` → price breakdown |
| POST | `/api/print/order` | quote + `customer{...}` → reference |
| GET | `/api/print/orders` | recent print requests (local only) |
| POST | `/api/refresh` | start background catalogue re-scan (local only) |
| GET | `/api/refresh` | job status + log |
| GET | `/api/health` | counts, generated_at, provider/storyblok flags |

## Room — a wallet-gated 3D mesh gallery (`/room`)

An immersive room built on the CC-BY **"Richard's Art Gallery - Audio Tour"**
model by *shinymagic* (Sketchfab), extended with a Sculta-generated ring of
right-angle hallways so every Janis work fits. Visitors walk the gallery and
hang the Janis photographs their connected Tezos wallet owns on the walls.
Attribution is shown bottom-left in the room (`#room-credit`, CC BY 4.0) —
required by the model licence.

- **Assets / rebuild** — `scripts/room_build.py <source.glb>` produces:
  - `models/gallery.glb` — editable base: original pencil-drawing artworks and
    the closed east door removed, west doorway cut into Room C, animation
    stripped, textures downscaled/WebP + quantized (≈7.5 MB);
  - `models/gallery_annex.glb` + `models/annex.sculta` — the annex: a 2.6 m-wide
    ring corridor (x −17.3..33.3, z −12.3..12.3) with east/west connectors into
    Rooms A and C, skirting, ceiling light strips and door collars, built with
    the local Sculta-Pipe (`sculta eval --strict --scene`);
  - `data/rooms.json` — the single `richards` gallery config (see below).
  Requires the Sculta binary (`SCULTA_BIN`) and `npx gltf-transform` in
  `gallery/` (`npm install`). The original Sketchfab GLB is not committed;
  the two output GLBs and `.sculta` source are.
- **Valid wall space** — `scripts/room_build.py` defines the `walls` array:
  measured wall surfaces of the two round rooms (true centres/radii, arcs cut
  around doors, curtain/spotlight, plant and projection props), the original
  corridor's true wall planes (split around a projection piece), and every
  annex wall face. Line walls: `{ id, type:"line", a:[x,z], b:[x,z], n:[nx,nz],
  y0, y1, pad }`; round-room arcs: `{ id, type:"arc", c:[x,z], r, a0, a1, y0,
  y1, pad }`. Slot layout is optimised from this wall network: each run is
  tiled with evenly spaced rows (2 rows on 3 m annex walls, 1 row in the 2.5 m
  original rooms/corridor) at a 1.30–1.32 m pitch inside the wall's usable
  height band and end padding, producing 482 slots (S001…S482, ordered from
  the Room A entrance along the corridor, Room C and around the ring). The
  config shape is `{ version, default, galleries: [{ id, name, scene:
  { modelUrl, annexUrl }, attribution:{ title, author, license, url },
  initial:{ position, target, fov }, views:[{ name, pivot, position, target,
  fov }], walls:[…], slots:[{ id, pos, normal, w, h }] }] }`. It lives in
  `data/rooms.json` and the Storyblok `organisation` story's `rooms_json`
  field; `gallery_core._clean_rooms()` validates/clamps walls, slots (max 800)
  and attribution; `POST /api/organization {"rooms": …}` saves it (Storyblok
  admin session in production, direct write locally).
- **Engine** — `gallery/src/room.js` is a three.js app (`GLTFLoader`,
  `gallery/package.json` with `npm run build` → `vendor/janis-room.js` +
  `vendor/janis-room.css`, minified). The original rooms render with their
  baked unlit materials; the annex gets procedural canvas textures
  (plaster/wood-plank/ceiling) mapped with world-space box UVs and unlit
  materials so both halves match. Artworks are individual planes; all frames
  share one `InstancedMesh`; 482 placeholders share two dashed canvas
  materials. Controls: drag to look, wheel to dolly, **Walk** toggles WASD
  free-roam at eye height 1.62 m (Shift = faster, Esc returns to Look), and
  the **Views** menu flies the camera to the saved views over 620 ms. On
  touch/mobile devices (`body.touch`), pressing and dragging in the lower-left
  half shows a floating circular joystick (`#joy`) that moves the camera in the
  look direction (works in both modes), while dragging on the right half turns
  the view; the joystick UI sits bottom-left by default and hides on desktop.
  Gate and magenta owner tile on the main page are unchanged (`app.js`
  `roomCell`, `S.roomEligible`).
- **Hanging works** — owned works (newest first, `/api/catalog` filtered to
  `CREATOR_ADDRESS`) auto-hang into the lowest-numbered free slots on load, or
  restore from `localStorage['janis-room:<tz>:<gallery>']`. **Your works**
  tray: click an item to hang/unhang; **drag** an item from the tray onto the
  scene to see a green/red in-world ghost rect that snaps to the nearest free
  slot on the wall under the cursor (red + toast when that wall has no free
  slot). **Hang all** fills up to capacity; **Clear** empties. Clicking a hung
  work opens its info card (three raycast on the art meshes). Works are fitted
  to slot aspect ratios with a dark frame behind.
- **Buying in the room + SOLD celebration** — if a work has an XTZ listing on
  objkt, its card shows **Buy now · price**; the first click arms it
  (`Confirm purchase · price`), the second calls
  `window.JanisWallet.buyObjkt()` against the objkt order book (same flow as
  the main site's detail view). After a confirmed/submitted purchase the
  listing/edition count is updated locally, the artwork card shows the tzkt
  link and a `SOLD` tag, and ownership is refreshed after 2.5 s so the new
  piece appears in Your works. A sale triggers `celebrateSale(uid)`: additive
  swirling light sprites + gold/magenta torus rings orbiting the artwork for
  ~7.8 s, a persistent in-world `SOLD` badge on the frame, a full-screen
  confetti canvas (`#confetti`), pulsing screen flash (`#sale-flash`) and a
  popping **SOLD** banner (`#sold-banner`). The room polls `/api/catalog`
  every 45 s (and on tab focus) via `pollSales()`; when a previously listed
  work disappears from listings or an edition's `amount_left` drops, it
  celebrates that sale too. Unlisted works offer `View on objkt ↗` /
  `Buy on …` links instead. `window.__room.celebrate(uid, info)` and
  `window.__room.pollSales()` are exposed for demos/tests.
- **Admin placeholder editor** — admin wallets get **Edit**. Edit mode hides
  hung works, shows all placeholders and opens the panel:
  - **click a wall** to add a placeholder snapped to the nearest valid wall
    run (clamped inside the wall's height/end bounds and nudged to the nearest
    non-overlapping spot; clicking near an existing placeholder selects it);
  - **drag a placeholder** to grab and slide it along the walls live (it snaps
    to the wall under the cursor, avoids overlaps, and snaps back with a toast
    when no free space is available);
  - selected placeholders can be resized (W/H), **Move** (click a new wall
    spot), deleted (`Delete`/Backspace) and **Set opening view** stores the
    camera pose/fov as `initial`;
  - **Fill empty walls** re-tiles any unoccupied valid wall space with slots;
  - **Save** posts the whole rooms config (signing the admin challenge on 401)
    — the response (`data.organization.rooms` or `data.rooms`) refreshes the
    in-memory config; **Discard** re-fetches the saved config.
- **Wall snapping / programmatic placeholders** — all snapping uses the
  analytic `walls` network (fast ray/plane and ray/circle intersections, no
  mesh picking). `window.__room.placeholders` exposes:
  `list()`, `walls()`, `add({ wallId, t, y, w, h } | { pos:[x,y,z], w, h })`,
  `addMany([...])`, `fill({ w, h, pitch })`, `remove(id)`,
  `move(id, { wallId, t, y } | { pos })`, plus `window.__room.snap(pos, w, h)`
  returning the snapped position/normal/wall. Additions made in edit mode mark
  the config dirty for **Save**; outside edit mode updates are in-memory until
  `saveRoomsConfig()` is called (admin session required).
- **Routing/deploy** — `room.html` mirrors `gallery.html` (`/room` and
  `/gallery` both serve it; `cleanUrls` makes a `/room` rewrite unusable — keep
  both files in sync). `gallery/` build sources are ignored by Vercel;
  `models/` (two GLBs + `.sculta`) and `vendor/janis-room.*` ship as static
  assets. `server.py` maps both routes and serves `models/`. `data/rooms.json`
  is the fallback/seed when Storyblok has no `rooms_json`. `window.__room` also
  exposes `simulateTez(address)`, `switchGallery(id)`, `hang/unhang/toggleItem/
  hangAll/clearWorks`, `enterEditMode/exitEditMode`, `saveRoomsConfig`,
  `discardEdit`, `setOpeningView`, `toggleMode`, `view(i)`, `flyToView(v)` and
  `placeholders` for local automation.
- **Future (not built yet)** — live chat and visitor avatars in the room, and a
  radio playing a curated Janis playlist.

## Admin handoff document (`/admin#help` → `/admin/handoff`)

The handoff guide (EN/فارسی) lives in the content admin's **Help** tab as a
second `adm-card` (next to "How to add highlights"), shown only when `canEdit()`
is true (signed-in admin wallet on Storyblok, or local backend). Its two
buttons open `/admin/handoff?lang=fa` / `?lang=en` in a new tab. Strings are in
`i18n.js` (ko + fa).

The document is **not** a static file under the web root and adds **no new
serverless function** (the Hobby plan caps deployments at 12 Python functions,
and the project already uses 12). Instead `api/admin/config.py` carries the
document HTML (`_HANDOFF_HTML`, `render_handoff(lang)`, `HANDOFF_DENY_HTML`)
and answers requests with `?handoff=1`; `vercel.json` rewrites
`/admin/handoff` → `/api/admin/config?handoff=1`. Access requires the admin
session cookie (`gallery_core.get_admin_session`), except on the local backend;
without it the route returns `403` with a small "Admins only — sign in at
/admin" page. Responses are `Cache-Control: private, no-store`, `Vary: Cookie`,
`X-Robots-Tag: noindex`. `server.py` serves the same route locally via
`_load_admin_config_module()`. Old `/help` links 302/307 to `/admin#help`
(`vercel.json` redirects + `server.py`).

Content: accounts to create; Storyblok ownership transfer + tokens; Vercel
project transfer + env vars; GitHub repo transfer + Git relink; Gandi domain
ownership change (Domain Contacts → Change → third party, 15-day confirm/import
window, DNS records to leave alone); Gandi Mail mailbox creation and
`webmail.gandi.net` login. Every numbered step and checklist row has a tick
checkbox (`input.hp-tick` with a shared `data-tick="s<section>-<index>"` id in
both languages, e.g. `s0-0..s0-2` = Storyblok steps 1–3, `s0-1` = Transfer
ownership, `s0-3` = create the Personal access token). Tick state is shared and
admin-only: the doc fetches `GET /api/admin/config?handoff=1&ticks=1` and
saves changes with `POST /api/organization {"handoff_ticks": {...}}`, stored in
the Storyblok `organisation` story field `handoff_ticks_json` (local fallback
`data/handoff_ticks.json`; `_clean_ticks()` keeps only true `sN-M` keys). It is
mirrored across the EN/FA views and checked rows get the `.done` class; a
"Saving… / Saved ✓" indicator sits in the doc header. Seeded state: steps 1–3
done, step 4 not.

## Deploying to Vercel

**Live:** https://www.janisour.com (Vercel project `janisour-site`, team
`rbpollocks-projects`; aliases `janisour-site.vercel.app`). Source on GitHub:
`rbpollock/janisour-site`, connected to the Vercel project so pushes to `main`
auto-deploy to production.

Static files are served from the repo root; API routes are Python functions
in `api/` (`api/catalog.py`, `api/about.py`, `api/organization.py`,
`api/print/*.py`, …) sharing `api/gallery_core.py` (copy of the root
`gallery_core.py`; keep them in sync with `scripts/sync_api_core.sh`).
`data/art/` is served as static assets. `wallet/` sources and `scripts/` are
excluded from the deployment by `.vercelignore` (patterns for root files are
anchored: `/server.py`, `/gallery_core.py` — an unanchored `gallery_core.py`
would also exclude `api/gallery_core.py`).

**Important project setting:** the Framework Preset must be **Other**, not
Python. Vercel's Python preset expects a single ASGI/WSGI entrypoint and
rejects a file-per-endpoint `api/` project; `Other` enables the classic
`api/` directory mapping where each `.py` file is its own function. Set it
once:

```bash
vercel project update janisour-site --framework other --scope rbpollocks-projects
```

Deploy:

```bash
cp gallery_core.py api/gallery_core.py
vercel --yes --prod --scope rbpollocks-projects
```

`api/gallery_core.py` and `data/*.json` are bundled into every function
automatically (they are part of the uploaded source tree). `data/art/v/*.mp4`
are served as static assets (Vercel static supports HTTP Range requests for
video; the local `server.py` also implements `Range`/`206`).

Environment variables (all optional): `STORYBLOK_TOKEN`,
`STORYBLOK_SPACE_ID`, `STORYBLOK_ABOUT_SLUG`, `STORYBLOK_ORG_SLUG`,
`STORYBLOK_REGION`, `STORYBLOK_VERSION`, `STORYBLOK_CACHE_TTL`,
`ADMIN_TEZ`, `ADMIN_EVM`, `PRINT_PROVIDER`, `PRODIGI_API_KEY`,
`PUBLIC_BASE_URL`, `PORT` (local, default 8771). Set `STORYBLOK_TOKEN` (and
`STORYBLOK_SPACE_ID`) in Vercel for Production + Preview so the hosted site
reads content from Storyblok:
`vercel env add STORYBLOK_TOKEN production --scope rbpollocks-projects`.

## Project layout

```
index.html, style.css, app.js    wall, detail, index, about, print dialog, wallet UI
admin.html, admin.js             content management (About / Organisation / Print / Catalogue)
server.py                        local dev server (static + API)
gallery_core.py                  shared catalogue / about / print / refresh logic
api/                             Vercel Python functions (api/print/*.py, api/admin/config.py)
scripts/catalog.py               objkt + transient catalogue builder & image/video mirror
scripts/storyblok_setup.py       creates Storyblok content types + stories, grabs the public token
scripts/sync_api_core.sh         copies gallery_core.py → api/gallery_core.py
wallet/src/index.js              wallet bridge source (Beacon/Taquito + ethers)
wallet/verify-buy.mjs            fulfill_ask encoding dry-run for all marketplaces
vendor/janis-wallet.js           prebuilt wallet bridge (lazy-loaded)
data/catalog.json                baked catalogue (431 works)
data/art/, data/art/t/           mirrored images (detail / wall thumbs)
data/art/v/                      mirrored video works (H.264 mp4, deduped by CID)
data/about.json, organization.json, print_products.json, admins.json
.env.local                        local secrets (STORYBLOK_TOKEN) — git-ignored
data/print_orders.json           created at runtime (local studio requests)
```

## Notes & next steps

- **transient.xyz order book** — EVM wallet connection is ready; the purchase
  call (auction bid / buy-now against Transient's auction contract) is the
  next integration. Listings currently deep-link to transient.xyz.
- **Video works** — 18 mp4 pieces (16 unique files) are mirrored locally and
  transcoded to web-friendly H.264; the opened work plays muted & looped (Sound
  on/off toggle in the detail panel) and the mobile detail sheet plays with
  native controls. The original IPFS media link is still available.
- **Admin auth** — the Admin shortcut is a wallet-allowlist UI gate; hosted
  content edits happen inside Storyblok's authenticated editor (the hosted site
  has no write endpoints), and local `/admin` writes only work on the dev
  server. If you later want /admin itself to write to Storyblok, a Management
  API token + wallet-signed session would be the path.
- **Storyblok content organisation** — About is wired; if you want Storyblok
  to also drive collections/layout, `organization.json` is the natural
  mapping point (same shape as a Storyblok story's content fields).
- The first visit runs a short intro (black cells → counter → colour fade).
  It is skipped for deep links and for `prefers-reduced-motion`.

## Keeping the catalogue fresh

- `.github/workflows/catalog.yml` rebuilds `data/catalog.json` + `data/art/` daily at 06:23 UTC and can be run on demand (`workflow_dispatch`). It commits the result; Vercel auto-deploys `main`.
- On Vercel the admin **Catalogue → Re-scan catalogue** button dispatches that workflow through GitHub's API. Set `GITHUB_ACTIONS_TOKEN` (fine-grained GitHub token with Actions: read/write on `rbpollock/janisour-site`) in the Vercel project environment. Without the token the endpoint explains that rescans run on the daily schedule; locally `POST /api/refresh` still spawns `scripts/catalog.py`.
- Newly created works (on-chain `created_at` within 30 days) get a chartreuse "New" badge + ring on the wall and a bright **New** strip at the top of the Index panel.

## Languages (English / 한국어 / فارسی)

- `i18n.js` loads in `page.html`, `highlights.html` and `admin.html`. It detects the language in this order: `?lang=en|ko|fa` → saved `localStorage` preference → server region hint (`<meta name="janis-default-lang">`, set from Vercel's `x-vercel-ip-country`: IR/AF/TJ → fa, KR/KP → ko) → browser `navigator.languages` → timezone (`Asia/Seoul`, `Asia/Tehran`, …) → English.
- Farsi switches the document to `dir="rtl"`; Korean/Persian get appropriate font stacks in `style.css`.
- Compact `EN / 한 / فا` buttons in the wall header, `/highlights` header and admin header cycle languages (saved per browser). Dynamic text is translated by a MutationObserver + count patterns; editorial content (artwork titles, highlight copy, About) is shown as written.
- `fmtDate()` in `app.js` and the print dialog’s country/paper labels use locale-aware formatting.

## Burned works (0 owners) & hidden items

- Objkt's holders query returns the Tezos burn address (`tz1burnburnburnburnburnburnburjAYjjX`) and zero-balance creator rows. `scripts/catalog.py` excludes both, sets `owners` to the real holder count and marks an item `burned: true` when no holder remains. `gallery_core._normalize_catalog_item` applies the same rule at read time for older catalogue files.
- Burned works are hidden automatically from the wall, collections, search, share metadata (`find_item`) and print orders. If a burned token is later transferred to a real owner, the next catalogue refresh makes it visible again.
- `GET /api/organization?hidden=1` (admin session) returns hidden works with reason (`burned` / manual), thumbnail, collection, uid and counts. `/admin` → Catalogue shows a **Hidden** KPI and a Hidden items section listing burned works plus manually hidden ones (manual rows can be restored there or on the Organisation tab).
