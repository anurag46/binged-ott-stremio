# Binged OTT — Stremio Addon

A Stremio **catalog addon** built from [Binged.com](https://www.binged.com),
India's OTT news/review site. It brings Binged's coverage into Stremio:

- **Binged: Latest OTT** — newest articles
- **Binged: Reviews** — review articles
- **Binged: What's Streaming** — weekly what's-streaming-on-OTT guides

Each item shows the article title, image and excerpt. Opening it gives a
"Read the article / where to watch on Binged.com" link that opens the full
article on Binged, where the streaming platform is listed.

> This addon does not host, scrape or provide any video streams. It only
> displays article metadata (title/excerpt/thumbnail) from Binged's public
> WordPress REST API and links back to Binged.com.

## Run it

Requires Node.js 18+ (no dependencies to install).

```bash
cd stremio-binged-addon
npm start
# Binged Stremio addon listening on http://127.0.0.1:7000/manifest.json
```

## Install in Stremio

Stremio needs the addon reachable over HTTPS to install it on most devices
(localhost works in Stremio desktop/web on the same machine).

1. Start the addon (above), or deploy it (below).
2. In Stremio, go to **Addons → Community Addons** (or paste into the
   addon search box) and enter the manifest URL:
   - Local: `http://127.0.0.1:7000/manifest.json`
   - Deployed: `https://your-host.example.com/manifest.json`
3. Click **Install**. The three Binged catalogs appear on your home board,
   and search inside them searches Binged articles.

## Deploy (free options)

Any Node host works since there are no dependencies:

- **Render / Railway / Fly.io / Koyeb:** create a web service from this
  folder, start command `npm start`. The host sets `PORT` automatically.
- **Your own server/VPS:** `PORT=7000 node server.js` behind an HTTPS
  reverse proxy (Caddy/nginx).

## How it works

- Data source: `https://www.binged.com/wp-json/wp/v2/posts` (public
  WordPress REST API), with featured images embedded.
- Responses are cached in memory for 15 minutes to be gentle on Binged.
- Endpoints: `/manifest.json`, `/catalog/movie/<id>.json`,
  `/meta/movie/binged:<slug>.json`, `/stream/movie/binged:<slug>.json`
  (the "stream" is an external link to the article).

## Troubleshooting

- Open `http://127.0.0.1:7000/health` — it reports whether the addon can
  reach Binged and shows a sample article.
- If you get a **403**, Binged's firewall is blocking that host/IP (common
  for datacenter/VPS IPs). Run it from a home network, or deploy to a
  different host and re-check `/health`.

## Customize

- Change catalogs/searches in the `CATALOGS` object in `server.js`
  (e.g. add a Hindi/Telugu/Tamil catalog using that category slug).
- Set `BINGED_BASE` if Binged ever moves domains.
