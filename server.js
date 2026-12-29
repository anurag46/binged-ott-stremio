// Binged for Stremio — a catalog addon built on Binged.com's public
// WordPress REST API (with RSS fallback). It surfaces Binged's latest OTT
// news, reviews and "what's streaming" guides inside Stremio and links
// back to the article. It does not host or provide any video streams.

const http = require('http');

const PORT = process.env.PORT || 7000;
const BASE = process.env.BINGED_BASE || 'https://www.binged.com';
const API = `${BASE}/wp-json/wp/v2`;
const CACHE_MS = 15 * 60 * 1000;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0 Safari/537.36';

const manifest = {
  id: 'community.binged.ott',
  version: '1.0.0',
  name: 'Binged OTT',
  description:
    "Latest OTT news, reviews and what's-streaming guides from Binged.com (Indian & regional OTT coverage). Opens the full article on Binged.",
  logo: 'https://www.binged.com/favicon.ico',
  resources: ['catalog', 'meta', 'stream'],
  types: ['movie'],
  idPrefixes: ['binged:'],
  catalogs: [
    {
      type: 'movie',
      id: 'binged-latest',
      name: 'Binged: Latest OTT',
      extra: [
        { name: 'search', isRequired: false },
        { name: 'skip', isRequired: false },
      ],
    },
    {
      type: 'movie',
      id: 'binged-reviews',
      name: 'Binged: Reviews',
      extra: [
        { name: 'search', isRequired: false },
        { name: 'skip', isRequired: false },
      ],
    },
    {
      type: 'movie',
      id: 'binged-streaming-guides',
      name: "Binged: What's Streaming",
      extra: [
        { name: 'search', isRequired: false },
        { name: 'skip', isRequired: false },
      ],
    },
  ],
  behaviorHints: { configurable: false },
};

// Catalog id -> WordPress category slug / search term.
const CATALOGS = {
  'binged-latest': {},
  'binged-reviews': { categorySlug: 'reviews' },
  'binged-streaming-guides': {
    categorySlug: 'ott-analysis',
    titleFilter: /streaming|what to watch|ott.*week|week.*ott/i,
  },
};

const cache = new Map();
async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function fetchText(url, accept) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'en-IN,en;q=0.9' },
  });
  if (!res.ok) throw new Error(`Binged ${res.status} for ${url}`);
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
  return decodeEntities(html.replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function slugFromLink(link) {
  try {
    const parts = new URL(link).pathname.split('/').filter(Boolean);
    return parts[parts.length - 1] || link;
  } catch {
    return link;
  }
}

// Normalized post: { slug, date, link, title, excerpt, poster }
function normalizeWpPost(post) {
  const media = post._embedded && post._embedded['wp:featuredmedia'];
  let poster;
  if (media && media[0]) {
    const sizes = (media[0].media_details && media[0].media_details.sizes) || {};
    poster =
      (sizes.medium_large && sizes.medium_large.source_url) ||
      (sizes.large && sizes.large.source_url) ||
      media[0].source_url;
  }
  return {
    slug: post.slug,
    date: post.date,
    link: post.link,
    title: stripHtml(post.title && post.title.rendered),
    excerpt: stripHtml(post.excerpt && post.excerpt.rendered),
    poster,
  };
}

function parseRss(xml) {
  const items = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  const tag = (item, name) => {
    const m = item.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
    return m ? decodeEntities(m[1]).trim() : '';
  };
  return items.map((item) => {
    const link = tag(item, 'link');
    const content = tag(item, 'content:encoded');
    const img =
      (item.match(/<media:content[^>]+url="([^"]+)"/) || [])[1] ||
      (content.match(/<img[^>]+src="([^"]+)"/) || [])[1];
    return {
      slug: slugFromLink(link),
      date: tag(item, 'pubDate'),
      link,
      title: stripHtml(tag(item, 'title')),
      excerpt: stripHtml(tag(item, 'description')),
      poster: img ? decodeEntities(img) : undefined,
    };
  });
}

async function categoryId(slug) {
  return cached(`cat:${slug}`, async () => {
    const cats = await fetchJson(`${API}/categories?slug=${encodeURIComponent(slug)}`);
    return Array.isArray(cats) && cats[0] ? cats[0].id : null;
  });
}

async function fetchPostsViaApi({ conf, search, skip, perPage }) {
  const params = new URLSearchParams({
    per_page: String(perPage),
    offset: String(skip),
    _embed: 'wp:featuredmedia',
    _fields: 'id,slug,date,link,title,excerpt,_embedded',
  });
  if (search) params.set('search', search);
  if (conf.categorySlug) {
    const id = await categoryId(conf.categorySlug);
    if (id) params.set('categories', String(id));
  }
  const posts = await fetchJson(`${API}/posts?${params}`);
  return (posts || []).map(normalizeWpPost);
}

async function fetchPostsViaRss({ conf, search, skip, perPage }) {
  let url;
  if (search) url = `${BASE}/?s=${encodeURIComponent(search)}&feed=rss2`;
  else if (conf.categorySlug) url = `${BASE}/category/${conf.categorySlug}/feed/`;
  else url = `${BASE}/feed/`;
  const xml = await fetchText(url, 'application/rss+xml, text/xml, */*');
  return parseRss(xml).slice(skip, skip + perPage);
}

// Binged's firewall blocks many datacenter IPs (403 on wp-json and /feed/),
// so the primary source is the public rss2json mirror of Binged's RSS feeds,
// which works from any host. Direct API/RSS remain as fallbacks.
async function fetchPostsViaRss2Json({ conf, search, skip, perPage }) {
  let feed;
  if (search) feed = `${BASE}/?s=${encodeURIComponent(search)}&feed=rss2`;
  else if (conf.categorySlug) feed = `${BASE}/category/${conf.categorySlug}/feed/`;
  else feed = `${BASE}/feed/`;
  const url =
    'https://api.rss2json.com/v1/api.json?rss_url=' +
    encodeURIComponent(feed) +
    `&count=${Math.min(skip + perPage, 100)}`;
  const data = await fetchJson(url);
  if (!data || data.status !== 'ok' || !Array.isArray(data.items)) {
    throw new Error('rss2json returned no items');
  }
  return data.items.slice(skip, skip + perPage).map((item) => ({
    slug: slugFromLink(item.link),
    date: item.pubDate,
    link: item.link,
    title: stripHtml(item.title),
    excerpt: stripHtml(item.description).replace(/\s*The post .* appeared first on Binged\s*\.?$/i, ''),
    poster: item.thumbnail || undefined,
  }));
}

async function fetchCatalogPosts(catalogId, skip, perPage) {
  const conf = CATALOGS[catalogId] || {};
  const key = `posts:${catalogId}:${skip}:${perPage}`;
  return cached(key, async () => {
    let posts;
    try {
      posts = await fetchPostsViaRss2Json({ conf, skip: 0, perPage: 100 });
    } catch (err) {
      console.error('rss2json failed, trying WP API:', err.message);
      try {
        posts = await fetchPostsViaApi({ conf, skip: 0, perPage: 100 });
      } catch (apiErr) {
        console.error('WP API failed, trying RSS:', apiErr.message);
        posts = await fetchPostsViaRss({ conf, skip: 0, perPage: 100 });
      }
    }
    if (conf.titleFilter) {
      const filtered = posts.filter((p) => conf.titleFilter.test(p.title));
      if (filtered.length >= 5) posts = filtered;
    }
    return posts.slice(skip, skip + perPage);
  });
}

async function fetchPosts({ catalogId, search, skip = 0, perPage = 50 }) {
  if (!search) return fetchCatalogPosts(catalogId, skip, perPage);
  // rss2json rate-limits brand-new search feeds without an API key, so
  // search locally across the three catalogs (recent ~100 articles each).
  const all = (
    await Promise.all(
      Object.keys(CATALOGS).map((id) => fetchCatalogPosts(id, 0, 100).catch(() => []))
    )
  ).flat();
  const seen = new Set();
  const term = search.toLowerCase();
  return all
    .filter((p) => {
      if (seen.has(p.slug)) return false;
      seen.add(p.slug);
      return (p.title + ' ' + p.excerpt).toLowerCase().includes(term);
    })
    .slice(skip, skip + perPage);
}

async function fetchPostBySlug(slug) {
  return cached(`post:${slug}`, async () => {
    try {
      const params = new URLSearchParams({
        slug,
        _embed: 'wp:featuredmedia',
        _fields: 'id,slug,date,link,title,excerpt,_embedded',
      });
      const posts = await fetchJson(`${API}/posts?${params}`);
      if (Array.isArray(posts) && posts[0]) return normalizeWpPost(posts[0]);
    } catch (err) {
      console.error('WP API lookup failed:', err.message);
    }
    try {
      const all = (
        await Promise.all(
          Object.keys(CATALOGS).map((id) => fetchCatalogPosts(id, 0, 100).catch(() => []))
        )
      ).flat();
      const match = all.find((p) => p.slug === slug);
      if (match) return match;
    } catch (err) {
      console.error('catalog lookup failed:', err.message);
    }
    // Fallback: reconstruct the article link from the slug. Binged URLs are
    // /<category>/<slug>/, so link to a site search for the slug instead of
    // guessing a category — the stream/meta still resolve.
    return {
      slug,
      date: undefined,
      link: `${BASE}/?s=${encodeURIComponent(slug.replace(/-/g, ' '))}`,
      title: slug.replace(/-/g, ' '),
      excerpt: 'Open on Binged.com',
      poster: undefined,
    };
  });
}

function toMetaPreview(post) {
  const year = post.date ? new Date(post.date).getFullYear() : NaN;
  return {
    id: `binged:${post.slug}`,
    type: 'movie',
    name: post.title,
    poster: post.poster,
    posterShape: 'landscape',
    description: post.excerpt,
    releaseInfo: Number.isFinite(year) ? String(year) : undefined,
  };
}

function sendJson(res, obj, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=900',
  });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

    if (url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(
        `<h1>Binged OTT — Stremio addon</h1>` +
          `<p>Install in Stremio with this manifest URL:</p>` +
          `<code>http://${req.headers.host}/manifest.json</code>` +
          `<p>Catalogs: Latest OTT, Reviews, What's Streaming guides from ` +
          `<a href="https://www.binged.com">Binged.com</a>. Articles open on Binged; no video is hosted.</p>`
      );
    }

    if (parts[0] === 'health') {
      try {
        const posts = await fetchPosts({ catalogId: 'binged-latest', perPage: 1 });
        return sendJson(res, { ok: true, sample: posts[0] || null });
      } catch (err) {
        // Still 200 so host health checks pass; `ok:false` tells the owner
        // Binged is unreachable from this host.
        return sendJson(res, {
          ok: false,
          error: String((err && err.message) || err),
          hint:
            'Binged may be blocking this host/IP (403). Run the addon from a home network or a different host.',
        });
      }
    }

    if (parts[0] === 'manifest.json') return sendJson(res, manifest);

    // /catalog/movie/<catalogId>.json  or  /catalog/movie/<id>/search=x&skip=50.json
    if (parts[0] === 'catalog' && parts[1] === 'movie' && parts[2]) {
      const catalogId = parts[2].replace(/\.json$/, '');
      if (!CATALOGS[catalogId]) return sendJson(res, { metas: [] });
      const extra = parts[3] ? parts[3].replace(/\.json$/, '') : '';
      const extraParams = new URLSearchParams(extra);
      const posts = await fetchPosts({
        catalogId,
        search: extraParams.get('search') || undefined,
        skip: Number(extraParams.get('skip') || 0),
      });
      return sendJson(res, { metas: posts.map(toMetaPreview) });
    }

    // /meta/movie/binged:<slug>.json
    if (parts[0] === 'meta' && parts[1] === 'movie' && parts[2]) {
      const slug = parts[2].replace(/\.json$/, '').replace(/^binged:/, '');
      const post = await fetchPostBySlug(slug);
      const preview = toMetaPreview(post);
      return sendJson(res, {
        meta: {
          ...preview,
          background: preview.poster,
          released:
            post.date && !Number.isNaN(Date.parse(post.date))
              ? new Date(post.date).toISOString()
              : undefined,
          links: [{ name: 'Read on Binged.com', category: 'Binged', url: post.link }],
        },
      });
    }

    // /stream/movie/binged:<slug>.json — external link to the article,
    // where Binged lists where the title is streaming.
    if (parts[0] === 'stream' && parts[1] === 'movie' && parts[2]) {
      const slug = parts[2].replace(/\.json$/, '').replace(/^binged:/, '');
      const post = await fetchPostBySlug(slug);
      return sendJson(res, {
        streams: [
          {
            name: 'Binged',
            title: 'Read the article / where to watch on Binged.com',
            externalUrl: post.link,
          },
        ],
      });
    }

    return sendJson(res, { error: 'not found' }, 404);
  } catch (err) {
    console.error(err);
    return sendJson(res, { error: String((err && err.message) || err) }, 500);
  }
});

server.listen(PORT, () => {
  console.log(`Binged Stremio addon listening on http://127.0.0.1:${PORT}/manifest.json`);
});
