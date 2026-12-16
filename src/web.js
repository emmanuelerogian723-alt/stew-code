// Web research for Stew Code: search, read pages, and pull a site's design tokens.
// No API key required. Optional Tavily or Brave keys upgrade the search.

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const stripTags = (html) =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

function decodeDdg(href) {
  const m = href.match(/uddg=([^&]+)/);
  if (!m) return href.startsWith('//') ? 'https:' + href : href;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return href;
  }
}

export function parseDuckDuckGo(html, limit = 6) {
  const out = [];
  const blockRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = blockRe.exec(html)) && out.length < limit) {
    const url = decodeDdg(m[1]);
    const title = stripTags(m[2]);
    if (!url.startsWith('http')) continue;
    out.push({ url, title });
  }
  if (!out.length) {
    const liteRe = /<a[^>]+class="result-link"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    while ((m = liteRe.exec(html)) && out.length < limit) {
      out.push({ url: decodeDdg(m[1]), title: stripTags(m[2]) });
    }
  }
  return out;
}

export async function search(query, { limit = 6, timeoutMs = 15000 } = {}) {
  const tavily = process.env.TAVILY_API_KEY;
  if (tavily) {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ api_key: tavily, query, max_results: limit }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      const body = await res.json();
      return (body.results || []).map((r) => ({ url: r.url, title: r.title, snippet: (r.content || '').slice(0, 300) }));
    }
  }

  const brave = process.env.BRAVE_API_KEY;
  if (brave) {
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`, {
      headers: { 'x-subscription-token': brave, accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      const body = await res.json();
      return (body.web?.results || []).map((r) => ({ url: r.url, title: r.title, snippet: stripTags(r.description || '').slice(0, 300) }));
    }
  }

  const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    headers: { 'user-agent': UA, accept: 'text/html' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const html = await res.text();
  const results = parseDuckDuckGo(html, limit);
  if (!results.length) throw new Error('search returned no results (the engine may be blocking; set TAVILY_API_KEY or BRAVE_API_KEY)');
  return results;
}

export async function fetchPage(url, { maxChars = 6000, timeoutMs = 20000 } = {}) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,*/*' }, signal: AbortSignal.timeout(timeoutMs) });
  const type = res.headers.get('content-type') || '';
  const raw = await res.text();
  const title = (raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
  const text = type.includes('html') ? stripTags(raw) : raw;
  return {
    status: res.status,
    url,
    title: stripTags(title),
    text: text.slice(0, maxChars),
    truncated: text.length > maxChars,
  };
}

const HEX = /#(?:[0-9a-f]{3}|[0-9a-f]{6})\b/gi;

/** Pull a usable design system out of a live site: colours, fonts, framework hints. */
export async function designTokens(url, { timeoutMs = 20000 } = {}) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html' }, signal: AbortSignal.timeout(timeoutMs) });
  const html = await res.text();
  const cssFiles = [...html.matchAll(/<link[^>]+href="([^"]+\.css[^"]*)"/gi)].map((m) => m[1]).slice(0, 4);

  let css = '';
  for (const href of cssFiles) {
    try {
      const abs = new URL(href, url).toString();
      const r = await fetch(abs, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(10000) });
      if (r.ok) css += '\n' + (await r.text());
    } catch {
      /* skip unreachable stylesheet */
    }
  }

  const source = html + '\n' + css;
  const counts = new Map();
  for (const m of source.match(HEX) || []) {
    const key = m.toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const colours = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([hex, n]) => ({ hex, count: n }));

  const fonts = [
    ...new Set(
      [...source.matchAll(/font-family\s*:\s*([^;}]+)/gi)]
        .map((m) => m[1].replace(/["']/g, '').trim())
        .filter((f) => f && f.length < 120),
    ),
  ].slice(0, 8);
  const vars = [...new Set([...source.matchAll(/--[a-z0-9-]{3,30}\s*:\s*([^;"'}]+)/gi)].map((m) => m[0].trim()))].slice(0, 20);
  const hints = [];
  if (/tailwind/i.test(source)) hints.push('tailwind');
  if (/bootstrap/i.test(source)) hints.push('bootstrap');
  if (/react|_next/i.test(source)) hints.push('react/next');
  if (/vue/i.test(source)) hints.push('vue');
  if (/font-awesome|feather|heroicons|lucide/i.test(source)) hints.push('icon-set');

  return {
    url,
    title: stripTags((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || ''),
    colours,
    fonts,
    cssVariables: vars,
    hints,
    stylesheets: cssFiles.length,
  };
}
