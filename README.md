# Binged OTT Weekly — Stremio Addon

Weekly-updated Stremio **catalogs of actual movies & series** releasing on
each OTT service, built from [Binged.com](https://www.binged.com)'s weekly
"What's Streaming on OTT This Week" lists.

Catalogs (movies and series separately):

- **OTT This Week: All Services**
- **OTT This Week: Netflix**
- **OTT This Week: Prime Video**
- **OTT This Week: JioHotstar**
- **OTT This Week: ZEE5**
- **OTT This Week: SonyLIV**
- **OTT This Week: Apple TV+**
- **OTT This Week: aha / Sun NXT / Lionsgate Play / MX Player / ETV Win**

The addon reads Binged's latest weekly lists (refreshed automatically,
cached 6 hours), extracts each title with its service and release date, and
resolves titles to IMDb ids via Cinemeta so your other addons can provide
metadata and streams. It does not host any video.

## Run it

Requires Node.js 18+ (no dependencies).

```bash
npm start
# http://127.0.0.1:7000/manifest.json
```

## Install in Stremio

Paste the deployed manifest URL into Stremio's addon search:

```
https://binged-ott-stremio.onrender.com/manifest.json
```

Deployed free on Render from this repo (build: `npm install`,
start: `npm start`). Free instances sleep when idle, so first load can
take about a minute.

## Choose platforms (v2.1.0)

Open https://binged-ott-stremio.onrender.com/configure, tick only the
platforms you want, then Install in Stremio (or copy the manifest link).
Only the ticked platform rows appear, and All Services only includes them.
Remove the old addon in Stremio first if rows duplicate.
