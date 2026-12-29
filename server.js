// Binged OTT Weekly — Stremio catalog addon.
// Builds weekly-updated catalogs of actual movies/series releasing on each
// OTT service (Netflix, Prime Video, JioHotstar, ZEE5, SonyLIV, Apple TV+,
// aha, Sun NXT, Lionsgate Play) from Binged.com's weekly "What's Streaming
// on OTT This Week" lists. Titles are resolved to IMDb ids via Cinemeta so
// other addons can provide metadata/streams. No video is hosted here.

const http = require('http');

const PORT = process.env.PORT || 7000;
const BASE = process.env.BINGED_BASE || 'https://www.binged.com';
const CACHE_MS = 12 * 60 * 60 * 1000; // weekly data: refresh every 12 hours
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const SERVICES = [
  { id: 'netflix', name: 'Netflix', match: /\bnetflix\b/i },
  { id: 'prime-video', name: 'Prime Video', match: /prime video|amazon prime/i },
  { id: 'jiohotstar', name: 'JioHotstar', match: /jio\s?hotstar|disney\+?\s?hotstar|\bhotstar\b/i },
  { id: 'zee5', name: 'ZEE5', match: /\bzee5\b/i },
  { id: 'sonyliv', name: 'SonyLIV', match: /sony\s?liv/i },
  { id: 'apple-tv', name: 'Apple TV+', match: /apple tv/i },
  { id: 'aha', name: 'aha', match: /\baha\b/i },
  { id: 'sun-nxt', name: 'Sun NXT', match: /sun\s?nxt/i },
  { id: 'lionsgate-play', name: 'Lionsgate Play', match: /lionsgate/i },
  { id: 'mx-player', name: 'MX Player', match: /mx player|amazon mx/i },
  { id: 'etv-win', name: 'ETV Win', match: /etv win/i },
];

function catalogDef(type, id, name) {
  return {
    type,
    id,
    name,
    extra: [
      { name: 'search', isRequired: false },
      { name: 'skip', isRequired: false },
    ],
  };
}

function buildManifest(selectedIds) {
  const selected = selectedIds && selectedIds.length ? SERVICES.filter((sv) => selectedIds.includes(sv.id)) : SERVICES;
  return {
  id: 'community.binged.ott',
  version: '2.1.0',
  name: 'Binged OTT Weekly',
  description:
    "Weekly-updated catalogs of movies & series releasing on each OTT service — Netflix, Prime Video, JioHotstar, ZEE5, SonyLIV, Apple TV+, aha, Sun NXT and more — from Binged.com's weekly OTT lists.",
  logo: 'https://www.binged.com/favicon.ico',
  resources: ['catalog', 'meta', 'stream'],
  types: ['movie', 'series'],
  idPrefixes: ['binged:'],
  catalogs: [
    catalogDef('movie', 'weekly-all', 'OTT This Week: All Services'),
    catalogDef('series', 'weekly-all', 'OTT This Week: All Services'),
    ...selected.flatMap((s) => [
      catalogDef('movie', `weekly-${s.id}`, `OTT This Week: ${s.name}`),
      catalogDef('series', `weekly-${s.id}`, `OTT This Week: ${s.name}`),
    ]),
  ],
  behaviorHints: { configurable: true },
  };
}
const manifest = buildManifest(null);
// Config segment: p-<serviceId,serviceId,...> e.g. p-netflix,prime-video,zee5
function parsePlatforms(seg) {
  if (!seg || !seg.startsWith('p-')) return null;
  const ids = seg.slice(2).split(',').filter((id) => SERVICES.some((sv) => sv.id === id));
  return ids.length ? ids : null;
}
function configurePage(host) {
  const boxes = SERVICES.map((sv) => `<label style="display:block;margin:8px 0;font-size:18px"><input type="checkbox" class="pf" value="${sv.id}" checked> ${sv.name}</label>`).join('');
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Binged OTT Weekly — Choose platforms</title></head>
<body style="font-family:sans-serif;max-width:520px;margin:24px auto;padding:0 16px">
<h2>Binged OTT Weekly</h2><p>Tick only the platforms you want. Only those rows will show in Stremio, and All Services will only include them.</p>
${boxes}
<p><button id="all" type="button">Select all</button> <button id="none" type="button">Clear all</button></p>
<p><a id="install" href="#" style="display:inline-block;background:#7b5bf5;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-size:18px">Install in Stremio</a></p>
<p>Or copy manifest link:<br><input id="link" readonly style="width:100%;padding:10px" onclick="this.select()"></p>
<script>
function upd(){var ids=[...document.querySelectorAll('.pf:checked')].map(x=>x.value);
 var url='https://${host}/p-'+ids.join(',')+'/manifest.json';
 document.getElementById('link').value=ids.length?url:'Tick at least one platform';
 document.getElementById('install').href=ids.length?('stremio://'+url.replace('https://','')):'#';}
document.querySelectorAll('.pf').forEach(x=>x.onchange=upd);
document.getElementById('all').onclick=()=>{document.querySelectorAll('.pf').forEach(x=>x.checked=true);upd();};
document.getElementById('none').onclick=()=>{document.querySelectorAll('.pf').forEach(x=>x.checked=false);upd();};
upd();
</script></body></html>`;
}

const cache = new Map();
const inflight = new Map();
async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  if (inflight.has(key)) return inflight.get(key);
  const promise = (async () => {
    try {
      const value = await fn();
      cache.set(key, { at: Date.now(), value });
      return value;
    } catch (err) {
      if (hit) {
        console.error('refresh failed, serving stale cache:', err.message);
        return hit.value;
      }
      throw err;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, promise);
  return promise;
}

async function fetchText(url, accept) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'en-IN,en;q=0.9' },
  });
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  return res.text();
}
async function fetchJson(url) {
  return JSON.parse(await fetchText(url, 'application/json'));
}

function decodeEntities(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&hellip;/g, '…')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}
function stripHtml(html = '') {
  return decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function slugify(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

// ---- Fetch Binged weekly articles (full content) via rss2json mirror ----
// Binged's firewall blocks many datacenter IPs, so rss2json is primary.
const isWeeklyTitle = (title) =>
  /what.?s streaming|what to watch.*week|ott releases|streaming on ott|top ott releases/i.test(title);

function parseRssItems(xml) {
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  const tag = (item, name) => {
    const m = item.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
    return m ? decodeEntities(m[1]).trim() : '';
  };
  return items.map((item) => {
    const content = tag(item, 'content:encoded');
    const img =
      (item.match(/<media:content[^>]+url="([^"]+)"/) || [])[1] ||
      (content.match(/<img[^>]+src="([^"]+)"/) || [])[1];
    return {
      title: stripHtml(tag(item, 'title')),
      link: tag(item, 'link'),
      pubDate: tag(item, 'pubDate'),
      content,
      description: tag(item, 'description'),
      thumbnail: img ? decodeEntities(img) : undefined,
    };
  });
}

async function fetchWeeklyArticles() {
  const feed = `${BASE}/category/ott-analysis/feed/`;
  let best = [];
  const errors = [];

  // 1) AllOrigins proxy (returns the raw RSS XML, base64-wrapped).
  //    Binged blocks datacenter IPs directly and rss2json rate-limits
  //    shared hosting IPs, so this is the most reliable route.
  try {
    const url = 'https://api.allorigins.win/get?url=' + encodeURIComponent(feed);
    const data = await fetchJson(url);
    let xml = data && data.contents;
    if (xml && xml.startsWith('data:')) {
      const b64 = xml.split(',', 2)[1] || '';
      xml = Buffer.from(b64, 'base64').toString('utf8');
    }
    if (xml && xml.includes('<item>')) {
      best = parseRssItems(xml).filter((it) => isWeeklyTitle(it.title));
    }
  } catch (err) {
    errors.push('allorigins: ' + err.message);
  }

  // 2) rss2json mirror, smaller counts first (free tier rate-limits).
  if (best.length < 6) {
    for (const count of [25, 20, 10]) {
      try {
        const url =
          'https://api.rss2json.com/v1/api.json?rss_url=' +
          encodeURIComponent(feed) +
          `&count=${count}`;
        const data = await fetchJson(url);
        if (data && data.status === 'ok' && Array.isArray(data.items)) {
          const weekly = data.items.filter((it) => isWeeklyTitle(it.title));
          const seenLinks = new Set(best.map((it) => it.link));
          best = best.concat(weekly.filter((it) => !seenLinks.has(it.link)));
          best.sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate));
          if (best.length >= 6) break;
        }
      } catch (err) {
        errors.push(`rss2json count=${count}: ` + err.message);
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  // 3) Direct feed (works from home networks).
  if (!best.length) {
    try {
      const xml = await fetchText(feed, 'application/rss+xml, text/xml, */*');
      best = parseRssItems(xml).filter((it) => isWeeklyTitle(it.title));
    } catch (err) {
      errors.push('direct: ' + err.message);
    }
  }

  if (!best.length) throw new Error(errors.join('; ') || 'no weekly articles found');
  return best.slice(0, 6); // latest ~6 weekly lists, newest first
}

// ---- Parse one weekly article into title entries ----
// Format: <p><strong>Title</strong></p><p>... premieres on <date> on <Service>.</p>
function parseArticle(item) {
  const html = item.content || item.description || '';
  const paras = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => m[1]);
  const entries = [];
  for (let i = 0; i < paras.length; i++) {
    const strong = paras[i].match(/<strong[^>]*>([\s\S]*?)<\/strong>/i);
    if (!strong) continue;
    // Heading paragraphs are mostly just the bold title.
    if (stripHtml(paras[i]).length > stripHtml(strong[1]).length + 4) continue;
    let rawTitle = stripHtml(strong[1]).replace(/^\d+\.\s*/, '').trim();
    if (!rawTitle || rawTitle.length < 2 || rawTitle.length > 100) continue;
    if (/^our verdict/i.test(rawTitle)) continue;
    let body = stripHtml(paras[i + 1] || '');
    if (/^streaming on:/i.test(body)) {
      body = body + '. ' + stripHtml(paras[i + 2] || '');
    }
    if (!body || /^the post /i.test(body)) continue;
    // Title may carry "(December 22, JioHotstar)".
    const paren = rawTitle.match(/\(([^)]*)\)\s*$/);
    const haystack = rawTitle + '. ' + body;
    const service = SERVICES.find((sv) => sv.match.test(haystack));
    if (!service) continue;
    if (paren && SERVICES.some((sv) => sv.match.test(paren[1]))) {
      rawTitle = rawTitle.replace(/\s*\([^)]*\)\s*$/, '').trim();
    }
    const dateMatch = haystack.match(
      /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?\b/i
    );
    const isSeries =
      /\bseason\s*\d|\bseries\b|\bepisodes?\b/i.test(rawTitle + ' ' + body) &&
      !/\bfilm\b|\bmovie\b/i.test(body.slice(-160));
    entries.push({
      title: rawTitle,
      cleanTitle: rawTitle
        .replace(/\s*season\s*\d+.*$/i, '')
        .replace(/\s*part\s*\d+.*$/i, '')
        .trim(),
      service: service.id,
      serviceName: service.name,
      releaseText: dateMatch ? `${dateMatch[1]} ${dateMatch[2]}` : undefined,
      description: body.replace(/^streaming on:[^.]*\.\s*/i, ''),
      guessedType: isSeries ? 'series' : 'movie',
      articleLink: item.link,
      articleDate: item.pubDate,
      poster: item.thumbnail || undefined,
    });
  }
  return entries;
}

// ---- Resolve title to IMDb id via Cinemeta ----
function norm(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
async function resolveTitle(entry) {
  const types = entry.guessedType === 'series' ? ['series', 'movie'] : ['movie', 'series'];
  for (const type of types) {
    try {
      const url = `https://v3-cinemeta.strem.io/catalog/${type}/top/search=${encodeURIComponent(
        entry.cleanTitle
      )}.json`;
      const data = await fetchJson(url);
      const metas = (data && data.metas) || [];
      const exact = metas.find((x) => norm(x.name) === norm(entry.cleanTitle));
      const pick = exact || null;
      if (pick) {
        return {
          id: pick.id,
          type: pick.type || type,
          name: entry.title,
          poster: pick.poster,
          posterShape: 'poster',
          releaseInfo: pick.releaseInfo,
          description: `${entry.serviceName}${entry.releaseText ? ' • ' + entry.releaseText : ''}\n\n${entry.description}`,
          genres: [entry.serviceName],
        };
      }
    } catch (err) {
      console.error('cinemeta lookup failed:', entry.cleanTitle, err.message);
    }
  }
  // Unresolved: keep it with a binged: id so it still shows in the catalog.
  return {
    id: `binged:${slugify(entry.title)}`,
    type: entry.guessedType,
    name: entry.title,
    poster: entry.poster,
    posterShape: 'landscape',
    description: `${entry.serviceName}${entry.releaseText ? ' • ' + entry.releaseText : ''}\n\n${entry.description}`,
    genres: [entry.serviceName],
    _articleLink: entry.articleLink,
  };
}

async function fetchWeeklyEntries() {
  return cached('weekly-entries', async () => {
    let articles;
    try {
      articles = await fetchWeeklyArticles();
    } catch (err) {
      console.error('live fetch failed, using snapshot:', err.message);
      const snapshot = require('./data.json');
      if (Array.isArray(snapshot.entries) && snapshot.entries.length) {
        return snapshot.entries;
      }
      throw err;
    }
    const seen = new Set();
    const raw = [];
    for (const article of articles) {
      for (const entry of parseArticle(article)) {
        const key = norm(entry.cleanTitle) + '|' + entry.service;
        if (seen.has(key)) continue;
        seen.add(key);
        raw.push(entry);
      }
    }
    // Resolve in small parallel batches.
    const resolved = [];
    for (let i = 0; i < raw.length; i += 8) {
      resolved.push(...(await Promise.all(raw.slice(i, i + 8).map(resolveTitle))));
    }
    // Attach service id for filtering (not part of meta preview output).
    resolved.forEach((meta, i) => {
      meta._service = raw[i].service;
    });
    console.log(`Weekly entries: ${resolved.length} from ${articles.length} articles`);
    return resolved;
  });
}

function sendJson(res, obj, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=3600',
  });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    let parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    const selectedPlatforms = parsePlatforms(parts[0]);
    if (selectedPlatforms) parts = parts.slice(1);

    if (parts[0] === 'configure') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(configurePage(req.headers.host));
    }
    if (url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(
        `<h1>Binged OTT Weekly — Stremio addon</h1>` +
          `<p>Install in Stremio with this manifest URL:</p>` +
          `<code>https://${req.headers.host}/manifest.json</code></p><p>Choose platforms: <a href="/configure">/configure</a></p><p>` +
          `<p>Weekly-updated catalogs per OTT service, from ` +
          `<a href="https://www.binged.com">Binged.com</a>'s weekly lists. No video is hosted.</p>`
      );
    }

    if (parts[0] === 'health') {
      try {
        const entries = await fetchWeeklyEntries();
        const byService = {};
        entries.forEach((e) => {
          byService[e._service] = (byService[e._service] || 0) + 1;
        });
        return sendJson(res, {
          ok: entries.length > 0,
          total: entries.length,
          byService,
          sample: entries.slice(0, 3).map((e) => e.name),
        });
      } catch (err) {
        return sendJson(res, { ok: false, error: String((err && err.message) || err) });
      }
    }

    if (parts[0] === 'manifest.json') return sendJson(res, buildManifest(selectedPlatforms));

    // /catalog/<type>/weekly-<service>.json[/search=x&skip=0.json]
    if (parts[0] === 'catalog' && parts[2]) {
      const type = parts[1];
      const catalogId = parts[2].replace(/\.json$/, '');
      const extra = parts[3] ? parts[3].replace(/\.json$/, '') : '';
      const extraParams = new URLSearchParams(extra);
      const search = (extraParams.get('search') || '').toLowerCase();
      const skip = Number(extraParams.get('skip') || 0);
      const serviceId = catalogId.replace(/^weekly-/, '');
      const entries = await fetchWeeklyEntries();
      const metas = entries
        .filter((e) => e.type === type)
        .filter((e) => serviceId === 'all' ? (!selectedPlatforms || selectedPlatforms.includes(e._service)) : e._service === serviceId)
        .filter((e) => !search || e.name.toLowerCase().includes(search))
        .slice(skip, skip + 100)
        .map(({ _service, _articleLink, ...meta }) => meta);
      return sendJson(res, { metas });
    }

    // Meta/stream only for unresolved binged: ids; tt ids are served by
    // Cinemeta and the user's other addons.
    if ((parts[0] === 'meta' || parts[0] === 'stream') && parts[2]) {
      const id = parts[2].replace(/\.json$/, '');
      const entries = await fetchWeeklyEntries().catch(() => []);
      const entry = entries.find((e) => e.id === id);
      if (!entry) return sendJson(res, parts[0] === 'meta' ? { meta: null } : { streams: [] });
      const { _service, _articleLink, ...meta } = entry;
      if (parts[0] === 'meta') {
        return sendJson(res, {
          meta: {
            ...meta,
            links: _articleLink
              ? [{ name: 'Binged weekly list', category: 'Binged', url: _articleLink }]
              : [],
          },
        });
      }
      return sendJson(res, {
        streams: _articleLink
          ? [{ name: 'Binged', title: 'Where to watch (Binged weekly list)', externalUrl: _articleLink }]
          : [],
      });
    }

    return sendJson(res, { error: 'not found' }, 404);
  } catch (err) {
    console.error(err);
    return sendJson(res, { error: String((err && err.message) || err) }, 500);
  }
});

if (require.main === module) {
  // Warm the cache on startup so the first catalog request is fast.
  fetchWeeklyEntries().catch((err) => console.error('warm-up failed:', err.message));
  server.listen(PORT, () => {
    console.log(`Binged OTT Weekly addon listening on http://127.0.0.1:${PORT}/manifest.json`);
  });
}

module.exports = { fetchWeeklyEntries };
