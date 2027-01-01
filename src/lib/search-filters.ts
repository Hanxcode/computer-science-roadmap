export interface SearchFilterSelection {
  type: readonly string[];
  path_kind: readonly string[];
  difficulty: readonly string[];
}

export interface SearchRecordFilters {
  readonly type?: readonly string[];
  readonly path_kind?: readonly string[];
  readonly difficulty?: readonly string[];
}

export function matchesDimension(
  values: readonly string[] | undefined,
  selected: readonly string[],
): boolean {
  return selected.length === 0 || selected.some((value) => values?.includes(value));
}

export function matchesSearchFilters(
  values: SearchRecordFilters,
  selected: SearchFilterSelection,
): boolean {
  return (
    matchesDimension(values.type, selected.type) &&
    matchesDimension(values.path_kind, selected.path_kind) &&
    matchesDimension(values.difficulty, selected.difficulty)
  );
}

export function hasSelectedFilters(selected: SearchFilterSelection): boolean {
  return [selected.type, selected.path_kind, selected.difficulty].some(
    (values) => values.length > 0,
  );
}
