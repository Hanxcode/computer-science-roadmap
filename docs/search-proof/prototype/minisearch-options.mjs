export function createMiniSearchOptions(segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' })) {
  return {
    fields: ['title', 'summary', 'tags', 'resourceType', 'body'],
    storeFields: [
      'id',
      'typeKey',
      'type',
      'title',
      'summary',
      'tags',
      'resourceType',
      'difficulty',
      'body',
      'url',
    ],
    tokenize: (text) =>
      [...segmenter.segment(String(text ?? ''))]
        .filter((part) => part.isWordLike)
        .map((part) => part.segment.toLowerCase()),
    processTerm: (term) => term.toLowerCase(),
    boost: { title: 8, summary: 4, tags: 3, resourceType: 3, body: 1 },
    combineWith: 'AND',
  };
}
