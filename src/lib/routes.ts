import { PATH_KIND_DETAILS, type PathKind } from './path-kinds.ts';

const normalizedBase = import.meta.env.BASE_URL.endsWith('/')
  ? import.meta.env.BASE_URL
  : `${import.meta.env.BASE_URL}/`;

export const routes = {
  home: normalizedBase,
  about: `${normalizedBase}about/`,
  search: `${normalizedBase}search/`,
  resources: `${normalizedBase}resources/`,
  pathKind(kind: PathKind) {
    return `${normalizedBase}${PATH_KIND_DETAILS[kind].segment}/`;
  },
  learningPath(kind: PathKind, pathSlug: string) {
    return `${normalizedBase}${PATH_KIND_DETAILS[kind].segment}/${pathSlug}/`;
  },
  learningStage(kind: PathKind, pathSlug: string, stageSlug: string) {
    return `${normalizedBase}${PATH_KIND_DETAILS[kind].segment}/${pathSlug}/stages/${stageSlug}/`;
  },
  knowledgePoint(slug: string) {
    return `${normalizedBase}knowledge/${slug}/`;
  },
  knowledgePointInPath(slug: string, pathSlug: string) {
    return `${normalizedBase}knowledge/${slug}/?path=${encodeURIComponent(pathSlug)}`;
  },
} as const;
