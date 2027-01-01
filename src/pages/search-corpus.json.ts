import type { APIRoute } from 'astro';
import { getCollection } from 'astro:content';
import { marked } from 'marked';

import { loadValidatedContent } from '../lib/content';
import { buildSearchCorpus } from '../lib/search-corpus';

function stripMarkup(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export const GET: APIRoute = async () => {
  const content = await loadValidatedContent();
  const points = await getCollection('points');
  const pointBodies = points.map((point) => {
    const html = marked.parse(point.body ?? '', { async: false });
    return [point.data.id, stripMarkup(html)] as const;
  });
  const records = buildSearchCorpus(content, new Map(pointBodies), import.meta.env.BASE_URL);

  return new Response(JSON.stringify(records), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};
