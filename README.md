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

## Content management, admin button & storage options

The content manager lives at `/admin` (`admin.html` + `admin.js`) and edits two
JSON documents:

- `data/about.json` — About panel content (title, name, handle, tagline,
  paragraphs, links, contact, footer).
- `data/organization.json` — `collection_order`, `collection_renames`,
  `hidden_collections`, `default_filter` (platform / collection / sort / sale),
  applied server-side in `gallery_core.get_catalog()`.

Every save goes through one of three storage backends, chosen automatically:

| Backend | When | Behaviour |
| --- | --- | --- |
| **Local files** | default when running `server.py` | writes `data/*.json` directly; changes appear on the next page load |
| **GitHub commits** | hosted, with `GITHUB_TOKEN` + `GITHUB_REPO` | builds the new JSON and commits `data/about.json` / `data/organization.json` via the GitHub Contents API; Vercel's Git integration redeploys and the live site updates in ~1 min |
| **Read-only** | hosted, no GitHub env | `/admin` shows a read-only notice |

**GitHub storage setup (recommended for hosted editing):**
- `GITHUB_TOKEN` — fine-grained PAT with `Contents: Read and write` on the repo
- `GITHUB_REPO` — e.g. `rbpollock/janisour-site`
- `GITHUB_BRANCH` — default `main`
- `ADMIN_PASSCODE` — passcode shown in the `/admin` unlock form
- `ADMIN_SECRET` — long random string used to HMAC-sign the 12-hour
  `janis_admin` HttpOnly session cookie

With GitHub storage active the hosted API requires a valid admin session for
writes (`POST /api/about`, `POST /api/organization` return 403 otherwise);
`POST /api/admin/login` verifies the passcode and sets the cookie, and
`POST /api/admin/logout` clears it. In this mode `/admin` shows an unlock card
and a **Sign out** link.

**Admin button when a wallet connects.** `/api/admin/config` publishes the
editor allowlist (`data/admins.json`, merged with comma-separated `ADMIN_TEZ`
and `ADMIN_EVM` env vars). On the wall, after any wallet connection the client
compares the connected Tezos (`tz…`) and EVM (`0x…`) addresses against that
list and reveals an **Admin** link in the top bar only for matches; it hides
again on disconnect. The allowlist intentionally ships with Janis's Tezos
address (`tz1gDzSR3djNf3fqZQ55Hp6BZUtvijoMfjU1`); add your own address to
`data/admins.json` (or the env vars) to see the button from your wallet. This
check is a UI gate only — hosted write security comes from the passcode
session above. A future hardening step is replacing the passcode with a
wallet-signed login (TZIP-10 `sign` / SIWE), verified server-side.

**Storyblok (optional, About only):** set `STORYBLOK_TOKEN` (Content API
token) and optionally `STORYBLOK_ABOUT_SLUG` (default `about`) and
`STORYBLOK_REGION` (`api` | `us` | `eu`). The server reads
`https://<region>.storyblok.com/v2/cdn/stories/<slug>` and maps fields:
`title`, `name`, `handle`, `tagline`, `paragraphs` (string, blank-line
separated, or a rich-text `body` doc), `links` (array of `{label,url}`),
`contact`, `footer`. When Storyblok is active the local About editor is
read-only and shows the source.

**Other options considered:** Vercel Blob / KV (or Supabase) would give instant
writes without a redeploy via a similar small adapter in `gallery_core.py`;
Storyblok would also cover collections/layout by mapping its fields onto the
`organization.json` shape. Both are drop-in behind the same `/admin` UI.

## API reference

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/catalog` | catalogue + organisation (collections ordered/renamed/hidden) |
| GET | `/api/about` | About content (Storyblok or local) |
| POST | `/api/about` | save About content (local, or admin session + GitHub storage) |
| GET/POST | `/api/organization` | read / save organisation overrides |
| GET | `/api/admin/config` | editor wallet allowlist, storage backend, session state |
| POST | `/api/admin/login` | `{passcode}` → HttpOnly admin session cookie (hosted) |
| POST | `/api/admin/logout` | clear the admin session |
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
automatically (they are part of the uploaded source tree). `data/art/v/*.mp4`
are served as static assets (Vercel static supports HTTP Range requests for
video; the local `server.py` also implements `Range`/`206`).

Environment variables (all optional): `ADMIN_TEZ`, `ADMIN_EVM`,
`ADMIN_PASSCODE`, `ADMIN_SECRET`, `GITHUB_TOKEN`, `GITHUB_REPO`,
`GITHUB_BRANCH`, `STORYBLOK_TOKEN`, `STORYBLOK_ABOUT_SLUG`,
`STORYBLOK_REGION`, `PRINT_PROVIDER`, `PRODIGI_API_KEY`,
`PUBLIC_BASE_URL`, `PORT` (local, default 8771).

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
data/art/v/                      mirrored video works (H.264 mp4, deduped by CID)
data/about.json, organization.json, print_products.json, admins.json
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
- **Admin auth** — local `/admin` is open by design (same machine); hosted
  writes go through the passcode session + GitHub storage. Wallet-signature
  login is the planned upgrade.
- **Storyblok content organisation** — About is wired; if you want Storyblok
  to also drive collections/layout, `organization.json` is the natural
  mapping point (same shape as a Storyblok story's content fields).
- The first visit runs a short intro (black cells → counter → colour fade).
  It is skipped for deep links and for `prefers-reduced-motion`.
