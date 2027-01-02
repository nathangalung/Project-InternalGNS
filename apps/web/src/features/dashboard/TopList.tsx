import { useId } from "react"
import EntityLink from "@/components/shared/EntityLink"
import { ui } from "@/lib/ui"
import type { TopRow } from "./topRows"

type TopListProps = {
  title: string
  caption: string
  kind: "client" | "vendor" | "product"
  rows: TopRow[]
  footer?: string
}

// Largest first, bars share scale.
export default function TopList({ title, caption, kind, rows, footer }: TopListProps) {
  const headingId = useId()
  if (rows.length === 0) return null
  const most = rows[0].size
  return (
    <section aria-labelledby={headingId} className={ui.panel}>
      <h3 id={headingId} className="m-0 text-sm font-semibold text-dark-900">
        {title}
      </h3>
      <p className="m-0 mt-0.5 text-[13px] text-dark-600">{caption}</p>
      <ol className="m-0 mt-4 flex list-none flex-col gap-4 p-0">
        {rows.map((r, i) => (
          <li key={r.id} className="grid grid-cols-[1rem_1fr] gap-x-3 text-[13px]">
            <span className="font-semibold tabular-nums text-dark-600">{i + 1}</span>
            <div className="min-w-0">
              <div className="flex items-baseline justify-between gap-4">
                <span className="line-clamp-2 min-w-0 font-medium text-dark-900 [overflow-wrap:anywhere]">
                  <EntityLink kind={kind} id={r.id} tone="name" title={r.name}>
                    {r.name}
                  </EntityLink>
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-dark-900">
                  {r.figure}
                </span>
              </div>
              <span aria-hidden="true" className="mt-1.5 block h-2 rounded-sm bg-dark-100">
                <span
                  className="block h-2 rounded-sm bg-primary-600"
                  style={{ width: `${(r.size / most) * 100}%` }}
                />
              </span>
              {r.note && <p className="m-0 mt-1 text-dark-600">{r.note}</p>}
            </div>
          </li>
        ))}
      </ol>
      {footer && (
        <p className="m-0 mt-4 border-t border-dark-200 pt-3 text-[13px] text-dark-700">{footer}</p>
      )}
    </section>
  )
}
