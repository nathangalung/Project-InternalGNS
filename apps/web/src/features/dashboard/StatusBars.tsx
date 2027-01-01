import { useId } from "react"
import { formatNumber } from "@/lib/format"
import { ui } from "@/lib/ui"
import type { DashboardStatusCount } from "@/types/api"

type StatusBarsProps = {
  title: string
  items: DashboardStatusCount[] | undefined
  // Rows held while loading
  rows: number
  onOpen: (status: string) => void
}

// Documents per status, bars share scale.
export default function StatusBars({ title, items, rows, onOpen }: StatusBarsProps) {
  const headingId = useId()
  const most = Math.max(1, ...(items ?? []).map((s) => s.count))
  return (
    <section aria-labelledby={headingId} className={ui.panel}>
      <h3 id={headingId} className="m-0 text-sm font-semibold text-dark-900">
        {title}
      </h3>
      <ul
        className="m-0 mt-3 flex list-none flex-col p-0"
        style={{ minHeight: `${rows * 2.25}rem` }}
      >
        {items?.map((s) => (
          <li key={s.status}>
            <button
              type="button"
              onClick={() => onOpen(s.status)}
              className={`-mx-2 grid h-9 w-[calc(100%+1rem)] grid-cols-[6.5rem_1fr_3rem] items-center gap-3 rounded-md px-2 text-left text-[13px] text-dark-700 hover:bg-dark-50 ${ui.focusRing}`}
            >
              <span>{s.label}</span>
              <span aria-hidden="true" className="h-2 rounded-sm bg-dark-100">
                <span
                  className="block h-2 rounded-sm bg-primary-600"
                  style={{ width: `${(s.count / most) * 100}%` }}
                />
              </span>
              <span className="text-right font-semibold tabular-nums text-dark-900">
                {formatNumber(s.count)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
