export const collectionSources = {
  paths: { pattern: '*.json', base: 'src/content/paths' },
  stages: { pattern: '*.json', base: 'src/content/stages' },
  modules: { pattern: '*.json', base: 'src/content/modules' },
  points: { pattern: '*.md', base: 'src/content/points' },
  placements: { pattern: '*.json', base: 'src/content/placements' },
  resources: { pattern: '*.json', base: 'src/content/resources' },
} as const;
