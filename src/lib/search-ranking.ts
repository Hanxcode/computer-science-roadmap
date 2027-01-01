interface TitledResult {
  title: string;
}

function normalizeTitleText(value: string): string {
  return value
    .normalize('NFKC')
    .toLocaleLowerCase('zh-CN')
    .replace(/[\s\p{P}\p{S}]+/gu, '');
}

function queryTerms(query: string): string[] {
  const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
  return [...segmenter.segment(query)]
    .filter((part) => part.isWordLike)
    .map((part) => normalizeTitleText(part.segment))
    .filter(Boolean);
}

function titlePriority(title: string, query: string): number {
  const normalizedTitle = normalizeTitleText(title);
  const normalizedQuery = normalizeTitleText(query);
  if (!normalizedTitle || !normalizedQuery) return 0;
  if (normalizedTitle === normalizedQuery) return 3;
  if (normalizedTitle.includes(normalizedQuery)) return 2;

  const terms = queryTerms(query);
  return terms.length > 0 && terms.every((term) => normalizedTitle.includes(term)) ? 1 : 0;
}

export function prioritizeTitleMatches<T extends TitledResult>(
  hits: readonly T[],
  query: string,
): T[] {
  return hits
    .map((hit, index) => ({ hit, index, priority: titlePriority(hit.title, query) }))
    .sort((left, right) => right.priority - left.priority || left.index - right.index)
    .map(({ hit }) => hit);
}
