// Names what narrowed an empty list.
export function emptyListText(
  list: { debouncedSearch: string; narrowed: boolean },
  empty: string,
): string {
  if (list.debouncedSearch) return `Tidak ada hasil untuk "${list.debouncedSearch}".`
  if (list.narrowed) return "Tidak ada hasil untuk filter ini."
  return empty
}
