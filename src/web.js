// Web research for Stew Code: search, read pages, pull design tokens.
// Backends are tried in order and the first that answers wins.
// Keyless backends work out of the box; keys upgrade quality.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function stripTags(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function decodeDdg(href) {
  const m = String(href).match(/uddg=([^&]+)/);
  if (!m) return href.startsWith('//') ? 'https:' + href : href;
  try { return decodeURIComponent(m[1]); } catch { return href; }
}

export function parseDuckDuckGo(html, limit = 8) {
  const out = [];
  const blockRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = blockRe.exec(html)) && out.length < limit) {
    const url = decodeDdg(m[1]);
    const title = stripTags(m[2]);
    if (!url.startsWith('http')) continue;
    out.push({ url, title, snippet: '' });
  }
  return out;
}

// Bing wraps every result in /ck/a?...&u=a1<base64url>. Decode it back to the real URL.
export function decodeBing(href) {
  const raw = String(href).replace(/&amp;/g, '&');
  const m = raw.match(/[?&]u=a1([A-Za-z0-9_\-=%]+)/);
  if (!m) return raw;
  const b64 = decodeURIComponent(m[1]).replace(/-/g, '+').replace(/_/g, '/');
  try {
    return Buffer.from(b64 + '='.repeat((4 - (b64.length % 4)) % 4), 'base64').toString('utf8');
  } catch {
    return raw;
  }
}

export function parseBing(html, limit = 8) {
  const out = [];
  const blocks = String(html).match(/<li class="b_algo"[\s\S]*?<\/li>/g) || [];
  for (const block of blocks) {
    if (out.length >= limit) break;
    const link = block.match(/<h2[^>]*>\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const url = decodeBing(link[1]);
    if (!/^https?:\/\//.test(url)) continue;
    if (/bing\.com\/ck\/a/.test(url)) continue;
    const title = stripTags(link[2]);
    const snip = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    out.push({ url, title, snippet: snip ? stripTags(snip[1]).slice(0, 220) : '' });
  }
  return out;
}

export function parseSearx(body, limit = 8) {
  const list = Array.isArray(body?.results) ? body.results : [];
  return list.slice(0, limit).map((r) => ({
    url: r.url,
    title: r.title || r.url,
    snippet: (r.content || '').slice(0, 220),
  })).filter((r) => r.url);
}

async function get(url, { timeoutMs = 15000, headers = {} } = {}) {
  const res = await fetch(url, {
    headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9', ...headers },
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'follow',
  });
  return { res, text: await res.text().catch(() => '') };
}

async function bingSearch(query, limit) {
  const { res, text } = await get('https://www.bing.com/search?q=' + encodeURIComponent(query) + '&count=' + Math.max(10, limit), { timeoutMs: 20000 });
  if (!res.ok) throw new Error('bing ' + res.status);
  const results = parseBing(text, limit);
  if (!results.length) throw new Error('bing returned no results');
  return results;
}

async function ddgSearch(query, limit) {
  const { text } = await get('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query), { timeoutMs: 20000 });
  const results = parseDuckDuckGo(text, limit);
  if (!results.length) throw new Error('duckduckgo returned no results');
  return results;
}

async function braveSearch(query, limit, key) {
  const { res, text } = await get('https://api.search.brave.com/res/v1/web/search?q=' + encodeURIComponent(query) + '&count=' + limit, {
    headers: { 'x-subscription-token': key, accept: 'application/json' },
  });
  if (!res.ok) throw new Error('brave ' + res.status);
  const body = JSON.parse(text);
  return (body.web?.results || []).slice(0, limit).map((r) => ({ url: r.url, title: r.title, snippet: stripTags(r.description || '').slice(0, 220) }));
}

async function tavilySearch(query, limit, key) {
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ query, max_results: limit, search_depth: 'basic' }),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error('tavily ' + res.status);
  const body = await res.json();
  return (body.results || []).slice(0, limit).map((r) => ({ url: r.url, title: r.title || r.url, snippet: (r.content || '').slice(0, 220) }));
}

async function exaSearch(query, limit, key) {
  const res = await fetch('https://api.exa.ai/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key },
    body: JSON.stringify({ query, numResults: limit, contents: { text: { maxCharacters: 300 } } }),
    signal: AbortSignal.timeout(25000),
  });
  if (!res.ok) throw new Error('exa ' + res.status);
  const body = await res.json();
  return (body.results || []).slice(0, limit).map((r) => ({ url: r.url, title: r.title || r.url, snippet: (r.text || '').slice(0, 220) }));
}

async function searxSearch(query, limit, baseUrl) {
  const { res, text } = await get(baseUrl.replace(/\/+$/, '') + '/search?q=' + encodeURIComponent(query) + '&format=json', { timeoutMs: 20000 });
  if (!res.ok) throw new Error('searxng ' + res.status);
  const results = parseSearx(JSON.parse(text), limit);
  if (!results.length) throw new Error('searxng returned no results');
  return results;
}

async function wikipediaSearch(query, limit) {
  const { text } = await get('https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=' + limit + '&srsearch=' + encodeURIComponent(query), { timeoutMs: 15000 });
  const body = JSON.parse(text);
  return (body.query?.search || []).map((r) => ({
    url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(r.title.replace(/ /g, '_')),
    title: r.title,
    snippet: stripTags(r.snippet || '').slice(0, 220),
  }));
}

/** Search the web. Tries every configured backend until one answers. */
export async function searchWeb(query, { limit = 8, keys = {}, searxUrl = '' } = {}) {
  const attempts = [];
  const run = async (name, fn) => {
    try {
      const results = await fn();
      if (!results?.length) throw new Error('empty');
      if (!relevant(results)) throw new Error('results did not match the query');
      return { engine: name, results };
    } catch (err) {
      attempts.push(name + ': ' + err.message);
      return null;
    }
  };

  // Bing degrades badly from datacenter IPs and sometimes answers with a
  // near-miss. Reject a backend whose results share no meaningful term with
  // the query, so the next backend gets a turn.
  const STOP = new Set(['the', 'a', 'an', 'of', 'in', 'on', 'for', 'and', 'or', 'to', 'is', 'are', 'what', 'when', 'who', 'how', 'why', 'nigeria', 'nigerian']);
  const terms = String(query).toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !STOP.has(t));
  const need = Math.min(2, terms.length);
  const matchedTerms = (results) => {
    const hay = results
      .map((r) => ((r.title || '') + ' ' + (r.snippet || '') + ' ' + (r.url || '')).toLowerCase())
      .join(' ');
    return terms.filter((t) => hay.includes(t)).length;
  };
  const relevant = (results) => (terms.length ? matchedTerms(results) >= need : true);

  const order = [];
  if (keys.tavily) order.push(['tavily', () => tavilySearch(query, limit, keys.tavily)]);
  if (keys.brave) order.push(['brave', () => braveSearch(query, limit, keys.brave)]);
  if (keys.exa) order.push(['exa', () => exaSearch(query, limit, keys.exa)]);
  if (searxUrl) order.push(['searxng', () => searxSearch(query, limit, searxUrl)]);
  order.push(['bing', () => bingSearch(query, limit)]);
  order.push(['duckduckgo', () => ddgSearch(query, limit)]);

  for (const [name, fn] of order) {
    const hit = await run(name, fn);
    if (hit) return { ...hit, attempts };
  }
  const wiki = await run('wikipedia', () => wikipediaSearch(query, limit));
  if (wiki) return { ...wiki, attempts };
  return { engine: 'none', results: [], attempts };
}

/** Fetch a page and return readable text plus its title. */
export async function fetchPage(url, { maxChars = 12000, timeoutMs = 25000 } = {}) {
  if (!/^https?:\/\//i.test(url)) throw new Error('only http(s) URLs can be fetched');
  const { res, text } = await get(url, { timeoutMs });
  if (!res.ok) throw new Error('fetch failed (' + res.status + ')');
  const title = (text.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || url;
  const article = (text.match(/<article[\s\S]*?<\/article>/i) || [])[0] || (text.match(/<main[\s\S]*?<\/main>/i) || [])[0] || text;
  const body = stripTags(article);
  return { url, title: stripTags(title), text: body.slice(0, maxChars), bytes: text.length };
}

/** Run several searches and read the top pages, so the model gets evidence not just links. */
export async function research(query, { limit = 6, read = 3, keys = {}, searxUrl = '' } = {}) {
  const found = await searchWeb(query, { limit, keys, searxUrl });
  const pages = [];
  for (const hit of found.results.slice(0, read)) {
    try {
      const page = await fetchPage(hit.url, { maxChars: 4000 });
      pages.push({ url: hit.url, title: page.title, excerpt: page.text.slice(0, 1800) });
    } catch {
      pages.push({ url: hit.url, title: hit.title, excerpt: hit.snippet || '', error: 'could not read page' });
    }
  }
  return { engine: found.engine, results: found.results, pages, attempts: found.attempts };
}

/** Pull colours, fonts and spacing hints from a live site. */
export async function designTokens(url) {
  const { res, text } = await get(url, { timeoutMs: 25000 });
  if (!res.ok) throw new Error('fetch failed (' + res.status + ')');
  const colours = {};
  for (const m of text.matchAll(/#[0-9a-f]{3,8}\b/gi)) {
    const hex = m[0].toLowerCase();
    colours[hex] = (colours[hex] || 0) + 1;
  }
  const topColours = Object.entries(colours).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([hex, n]) => ({ hex, uses: n }));
  const fonts = [...new Set([...text.matchAll(/font-family\s*:\s*([^;}{]+)/gi)].map((m) => m[1].trim()))].slice(0, 8);
  return { url, topColours, fonts, htmlBytes: text.length };
}

// Backwards-compatible alias used by webtools.js.
export const search = searchWeb;


/** Report which search engines actually answer from this network. */
export async function diagnoseSearch(query = 'stew code terminal agent') {
  const probes = [
    ['bing', async () => (await bingSearch(query, 3)).length],
    ['duckduckgo', async () => (await ddgSearch(query, 3)).length],
    ['brave', async () => (process.env.BRAVE_API_KEY ? (await braveSearch(query, 3, process.env.BRAVE_API_KEY)).length : 'no key')],
    ['tavily', async () => (process.env.TAVILY_API_KEY ? (await tavilySearch(query, 3, process.env.TAVILY_API_KEY)).length : 'no key')],
  ];
  const out = [];
  for (const [name, probe] of probes) {
    const started = Date.now();
    try {
      const count = await probe();
      out.push({ engine: name, ok: typeof count === 'number' && count > 0, detail: String(count), ms: Date.now() - started });
    } catch (err) {
      out.push({ engine: name, ok: false, detail: err.message.slice(0, 80), ms: Date.now() - started });
    }
  }
  return out;
}


/** Agent-style browsing: search, then actually read the top pages. */
export async function browse(query, { limit = 3, maxChars = 3000, timeoutMs = 25000 } = {}) {
  const found = await searchWeb(query, { limit: Math.max(limit, 5) });
  const results = found.results || found;
  const engine = found.engine || 'search';
  const pages = [];
  for (const result of results.slice(0, limit)) {
    try {
      const page = await fetchPage(result.url, { maxChars, timeoutMs });
      pages.push({ ...result, status: page.status, title: page.title || result.title, text: page.text });
    } catch (err) {
      pages.push({ ...result, error: err.message });
    }
  }
  return { engine, results, pages };
}
