import { ui } from "@/lib/ui"

export type FilterChip = { key: string; label: string; onRemove?: () => void }

type ActiveFiltersProps = {
  chips: FilterChip[]
  onClearAll?: () => void
}

// Applied filter chips above the table.
export default function ActiveFilters({ chips, onClearAll }: ActiveFiltersProps) {
  if (chips.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[13px] font-medium text-dark-500">Filter:</span>
      {chips.map((c) => (
        <span
          key={c.key}
          className="inline-flex items-center gap-1.5 rounded-md border border-primary-200 bg-primary-50 px-2.5 py-1 text-[13px] font-medium text-primary-700"
        >
          {c.label}
          {c.onRemove && (
            <button
              type="button"
              onClick={c.onRemove}
              aria-label={`Hapus filter ${c.label}`}
              className={`rounded-sm p-0 text-[15px] leading-none text-primary-700 ${ui.focusRing}`}
            >
              ×
            </button>
          )}
        </span>
      ))}
      {onClearAll && (
        <button
          type="button"
          onClick={onClearAll}
          className={`rounded-sm p-0 text-[13px] text-dark-500 underline underline-offset-2 ${ui.focusRing}`}
        >
          Hapus semua
        </button>
      )}
    </div>
  )
}
