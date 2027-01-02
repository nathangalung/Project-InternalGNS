import type { ReactNode } from "react"
import { ui } from "@/lib/ui"
import type { useDashboardRange } from "./hooks"
import PeriodFields from "./PeriodFields"
import { periodText } from "./period"

// Names the span, and its baseline.
export default function FiguresHeader({
  title,
  days,
  failed,
  children,
}: {
  title: string
  days: ReturnType<typeof useDashboardRange>
  failed?: boolean
  children?: ReactNode
}) {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="figures-title" className={ui.sectionTitle}>
            {title}
          </h2>
          <p className="m-0 mt-0.5 text-[13px] text-dark-600">
            {periodText(days.period)}, dibandingkan dengan {periodText(days.before)}.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3 max-sm:w-full">
          <PeriodFields range={days.range} onChange={days.setRange} />
          {children}
        </div>
      </div>
      {failed && (
        <p role="alert" className={ui.alert}>
          Gagal memuat angka dashboard. Muat ulang halaman untuk mencoba lagi.
        </p>
      )}
    </>
  )
}
