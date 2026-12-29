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
  image mirrored locally (thumb + 1600 px detail, WebP).
- **Elastic wall** — all works in one no-scroll grid; open a work to see it at
  full aspect with the wall recomposing around it; `←` / `→` to step through;
  `Esc` to close; `/` or `S` for the Index.
- **Index & filters** — search, platform chips, for-sale toggle, sort, and all
  29 collections with counts. Each state is deep-linkable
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
  print requests, and re-scan the catalogue. Storyblok is supported as the
  About source when `STORYBLOK_TOKEN` is set.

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
- Re-running is incremental and idempotent: existing images are reused, only
  new ones are fetched. Run it from the CLI or press **Re-scan catalogue** on
  the admin's Catalogue tab (spawns the script in the background).

```bash
python3 scripts/catalog.py                # fetch + mirror + rebuild
python3 scripts/catalog.py --skip-images  # rebuild metadata only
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
- **Studio mode (default):** order is validated and saved to
  `data/print_orders.json` (or `/tmp` on Vercel) and the customer gets a
  reference like `JP-20261229-0CJQ4`; the UI and email copy are explicit that
  no payment was taken because no lab is connected yet.
- **Live Prodigi mode:** set
  - `PRINT_PROVIDER=prodigi`
  - `PRODIGI_API_KEY=...`
  - `PUBLIC_BASE_URL=https://your-domain.tld` (so Prodigi can fetch the
    artwork print file from `data/art/...`)

  Orders are posted to `https://api.prodigi.com/v4.0/orders` with the
  configured SKU and recipient address; the Prodigi order id is stored on the
  order record and shown to the customer. Verify the SKUs in your Prodigi
  dashboard and adjust `prodigi_sku` in `data/print_products.json`.

Recent requests are visible in `/admin` → **Print**.

## Content management & Storyblok

- `data/about.json` — About panel content (title, name, handle, tagline,
  paragraphs, links, contact, footer). Editable in `/admin` → **About**.
- `data/organization.json` — `collection_order`, `collection_renames`,
  `hidden_collections`, `default_filter` (platform / collection / sort / sale).
  Editable in `/admin` → **Organisation** (order arrows, rename, visible
  checkbox, defaults). Applied server-side in `gallery_core.get_catalog()`.
- **Storyblok** (optional): set `STORYBLOK_TOKEN` (Content API token) and
  optionally `STORYBLOK_ABOUT_SLUG` (default `about`) and `STORYBLOK_REGION`
  (`api` | `us` | `eu`). The server reads
  `https://<region>.storyblok.com/v2/cdn/stories/<slug>` and maps fields:
  `title`, `name`, `handle`, `tagline`, `paragraphs` (string, blank-line
  separated, or a rich-text `body` doc), `links` (array of `{label,url}`),
  `contact`, `footer`. When Storyblok is active the local About editor is
  read-only and shows the source.

On Vercel the filesystem is read-only, so `/admin` saves are disabled there
with a clear message; edit locally and redeploy, or manage About in Storyblok.

## API reference

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/catalog` | catalogue + organisation (collections ordered/renamed/hidden) |
| GET | `/api/about` | About content (Storyblok or local) |
| POST | `/api/about` | save About content (local server only) |
| GET/POST | `/api/organization` | read / save organisation overrides |
| GET | `/api/print/options` | sizes, papers, countries, note |
| POST | `/api/print/quote` | `{uid,size,paper,qty,country}` → price breakdown |
| POST | `/api/print/order` | quote + `customer{...}` → reference |
| GET | `/api/print/orders` | recent print requests (local only) |
| POST | `/api/refresh` | start background catalogue re-scan (local only) |
| GET | `/api/refresh` | job status + log |
| GET | `/api/health` | counts, generated_at, provider/storyblok flags |

## Deploying to Vercel

**Live:** https://janisour-site.vercel.app (Vercel project `janisour-site`,
team `rbpollocks-projects`).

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
automatically (they are part of the uploaded source tree). On the hosted
deployment the filesystem is read-only: `/admin` saves and catalogue re-scans
are disabled with an explanatory message; use the local server for editing or
connect Storyblok.

Environment variables (all optional): `STORYBLOK_TOKEN`,
`STORYBLOK_ABOUT_SLUG`, `STORYBLOK_REGION`, `PRINT_PROVIDER`,
`PRODIGI_API_KEY`, `PUBLIC_BASE_URL`, `PORT` (local, default 8771).

## Project layout

```
index.html, style.css, app.js    wall, detail, index, about, print dialog, wallet UI
admin.html, admin.js             content management (About / Organisation / Print / Catalogue)
server.py                        local dev server (static + API)
gallery_core.py                  shared catalogue / about / print / refresh logic
api/                             Vercel Python functions (api/print/*.py for print routes)
scripts/catalog.py               objkt + transient catalogue builder & image mirror
scripts/sync_api_core.sh         copies gallery_core.py → api/gallery_core.py
wallet/src/index.js              wallet bridge source (Beacon/Taquito + ethers)
wallet/verify-buy.mjs            fulfill_ask encoding dry-run for all marketplaces
vendor/janis-wallet.js           prebuilt wallet bridge (lazy-loaded)
data/catalog.json                baked catalogue (431 works)
data/art/, data/art/t/           mirrored images (detail / wall thumbs)
data/about.json, organization.json, print_products.json
data/print_orders.json           created at runtime (local studio requests)
```

## Notes & next steps

- **transient.xyz order book** — EVM wallet connection is ready; the purchase
  call (auction bid / buy-now against Transient's auction contract) is the
  next integration. Listings currently deep-link to transient.xyz.
- **Video works** (18 mp4 pieces): the wall and detail show the cached still
  image; detail links to the original media through the IPFS gateway.
- **Admin auth** — `/admin` is local-only and unauthenticated by design; on
  Vercel it is read-only. Add auth if you ever expose writes publicly.
- **Storyblok content organisation** — About is wired; if you want Storyblok
  to also drive collections/layout, `organization.json` is the natural
  mapping point (same shape as a Storyblok story's content fields).
- The first visit runs a short intro (black cells → counter → colour fade).
  It is skipped for deep links and for `prefers-reduced-motion`.
