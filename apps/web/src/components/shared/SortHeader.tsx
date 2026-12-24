import type { ListSort } from "@/lib/list-search"
import { ui } from "@/lib/ui"
import SortIcon from "./SortIcon"

const sortHead = `inline-flex w-full items-center justify-center gap-1.5 rounded-sm p-0 font-bold uppercase tracking-[0.05em] ${ui.focusRing}`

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
  const next = dir === null ? first : dir === "asc" ? "desc" : "asc"
  return (
    <th
      className={`${tight ? ui.thTight : ui.thCenter} ${className}`}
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
