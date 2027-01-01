import type { ListSort } from "@/lib/list-search"
import { ui } from "@/lib/ui"
import SortIcon from "./SortIcon"

const sortHead = `inline-flex items-center gap-1.5 rounded-sm p-0 font-semibold ${ui.focusRing}`

type SortHeaderProps<K extends string> = {
  label: string
  sortKey: K
  sort: ListSort<K> | null
  onSort: (next: ListSort<K>) => void
  // First click's direction
  first?: "asc" | "desc"
  // Matches a tight table
  tight?: boolean
  className?: string
}

// Sortable table header.
export default function SortHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  first = "asc",
  tight = false,
  className = "",
}: SortHeaderProps<K>) {
  const dir = sort?.key === sortKey ? sort.dir : null
  const headClass = tight ? ui.thTight : ui.th
  const next = dir === null ? first : dir === "asc" ? "desc" : "asc"
  return (
    <th
      className={`${headClass} ${className}`}
      aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined}
    >
      <button
        type="button"
        className={sortHead}
        onClick={() => onSort({ key: sortKey, dir: next })}
      >
        <span>{label}</span>
        <SortIcon direction={dir} />
      </button>
    </th>
  )
}
