import { search, fetchPage, designTokens } from './web.js';
import { lookAtImage } from './vision.js';

function truncate(text, max) {
  return text.length <= max ? text : text.slice(0, max) + `\n... [${text.length - max} chars truncated]`;
}

/** Web research, design extraction and vision, as agent tools. */
export function makeWebTools({ root, config, maxOutputChars = 12000 }) {
  return {
    web_search: {
      risky: false,
      description:
        'Search the live web and get titles, URLs and snippets. Use it for news, current facts, competitor research and finding sites to study.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          limit: { type: 'integer', description: 'How many results, default 6' },
        },
        required: ['query'],
      },
      async run({ query, limit }) {
        const results = await search(query, { limit: Math.min(10, Math.max(1, limit || 6)) });
        return results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.snippet ? '\n   ' + r.snippet : ''}`).join('\n');
      },
    },

    web_fetch: {
      risky: false,
      description: 'Fetch a URL and return its readable text. Use after web_search to read the real page.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          max_chars: { type: 'integer', description: 'Default 6000' },
        },
        required: ['url'],
      },
      async run({ url, max_chars }) {
        const page = await fetchPage(url, { maxChars: Math.min(20000, max_chars || 6000) });
        return `# ${page.title || page.url} (${page.status})\n${page.text}${page.truncated ? '\n[truncated]' : ''}`;
      },
    },

    web_design: {
      risky: false,
      description:
        'Extract the design system of a live website: dominant colours, fonts, CSS variables and framework hints. Use when the user wants a site styled like another site.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string' } },
        required: ['url'],
      },
      async run({ url }) {
        const d = await designTokens(url);
        const colours = d.colours.map((c) => `${c.hex} (${c.count})`).join(', ');
        return [
          `site: ${d.title || url}`,
          `colours: ${colours || 'none found'}`,
          `fonts: ${d.fonts.join(', ') || 'none found'}`,
          `css vars: ${d.cssVariables.slice(0, 10).join('; ') || 'none'}`,
          `stack hints: ${d.hints.join(', ') || 'unknown'}`,
        ].join('\n');
      },
    },

    look_at_image: {
      risky: false,
      description:
        'Look at an image with a vision model. Accepts a workspace path or a URL. Use for screenshots, UI mockups, diagrams, scanned documents and OCR.',
      parameters: {
        type: 'object',
        properties: {
          source: { type: 'string', description: 'File path or https URL' },
          question: { type: 'string', description: 'What to look for, e.g. "extract every line of text"' },
        },
        required: ['source'],
      },
      async run({ source, question }) {
        const out = await lookAtImage({
          config,
          source,
          question: question || 'Describe this image in detail. If it contains text, transcribe it exactly.',
          root,
        });
        return truncate(out.text || '(no answer)', maxOutputChars);
      },
    },
  };
}
