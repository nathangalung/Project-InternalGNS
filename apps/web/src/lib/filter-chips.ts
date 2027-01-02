import type { FilterChip } from "@/components/shared/ActiveFilters"
import { formatDate, formatRupiah } from "@/lib/format"

// "1 Des 2026 sampai 31 Des 2026".
export function dateRangeText(from: string, to: string): string {
  if (!to) return `mulai ${formatDate(from)}`
  return from ? `${formatDate(from)} sampai ${formatDate(to)}` : `sampai ${formatDate(to)}`
}

// "Rp5.000 sampai tanpa batas".
export function totalRangeText(min: string, max: string): string {
  return `${formatRupiah(min)} sampai ${max ? formatRupiah(max) : "tanpa batas"}`
}

// Chips off default, removal keeps the page.
export function filterChips<F extends object>(
  search: { term: string; clear: () => void },
  filters: F,
  defaults: F,
  labels: { [K in keyof F]?: (value: F[K]) => string },
  patch: (update: (prev: F) => F) => void,
): FilterChip[] {
  const out: FilterChip[] = []
  if (search.term) {
    out.push({ key: "q", label: `Cari: "${search.term}"`, onRemove: search.clear })
  }
  for (const key of Object.keys(labels) as (keyof F & string)[]) {
    const label = labels[key]
    if (!label || filters[key] === defaults[key]) continue
    out.push({
      key,
      label: label(filters[key]),
      onRemove: () => patch((prev) => ({ ...prev, [key]: defaults[key] })),
    })
  }
  return out
}
