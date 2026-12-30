import { useId } from "react"
import StatCard from "@/components/shared/StatCard"
import { formatNumber, PENDING_FIGURE } from "@/lib/format"
import type { DashboardStatusCount } from "@/types/api"

type StatusTilesProps = {
  title: string
  items: DashboardStatusCount[] | undefined
  // Tiles held while loading
  slots: number
  // Opens the rows of one status.
  onOpen: (status: string) => void
}

// Tiles from API, blanks hold height.
export default function StatusTiles({ title, items, slots, onOpen }: StatusTilesProps) {
  const headingId = useId()
  if (items && items.length === 0) return null
  const count = items?.length ?? slots
  const cols =
    count > 5
      ? "min-[360px]:grid-cols-2 sm:grid-cols-3 2xl:grid-cols-6"
      : "min-[360px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-5"
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="text-base font-semibold text-dark-900">
        {title}
      </h2>
      <div className={`grid grid-cols-1 gap-4 ${cols}`}>
        {items
          ? items.map((s) => (
              <StatCard
                key={s.status}
                label={s.label}
                value={formatNumber(s.count)}
                onClick={() => onOpen(s.status)}
              />
            ))
          : Array.from({ length: slots }, (_, i) => (
              <StatCard key={i} label="&nbsp;" value={PENDING_FIGURE} />
            ))}
      </div>
    </section>
  )
}
