import type { ResourceType } from '../content/schemas.ts';
import { matchesDimension } from './search-filters.ts';

export interface ResourceFilterMetadata {
  readonly type: ResourceType;
  readonly pathIds: readonly string[];
  readonly language: string;
  readonly tags: readonly string[];
}

export interface ResourceFilterSelection {
  readonly type: readonly string[];
  readonly direction: readonly string[];
  readonly language: readonly string[];
  readonly tags: readonly string[];
}

export function matchesResourceFilters(
  metadata: ResourceFilterMetadata,
  selected: ResourceFilterSelection,
): boolean {
  return (
    matchesDimension([metadata.type], selected.type) &&
    matchesDimension(metadata.pathIds, selected.direction) &&
    matchesDimension([metadata.language], selected.language) &&
    matchesDimension(metadata.tags, selected.tags)
  );
}
