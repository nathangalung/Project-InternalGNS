import type { ReactNode } from "react"
import { ui } from "@/lib/ui"

// Timeline class primitives.
export const timeline = {
  card: "rounded-lg border border-dark-200 bg-white p-5",
  // No markers without preflight
  list: "relative flex list-none flex-col gap-4 pl-6 before:absolute before:bottom-2 before:left-[5px] before:top-2 before:w-px before:bg-dark-200 before:content-['']",
  item: "relative flex flex-col gap-0.5",
}

const title = `${ui.sectionTitle} mb-3`
const dotBase = "absolute -left-6 top-1 h-[11px] w-[11px] rounded-full border-2"

export function timelineDot(active: boolean): string {
  return active
    ? `${dotBase} border-primary-700 bg-primary-700`
    : `${dotBase} border-dark-300 bg-white`
}

export function timelineDate(active: boolean): string {
  return active ? "text-[13px] text-dark-700" : "text-[13px] text-dark-600"
}

export function timelineAction(active: boolean): string {
  return active ? "text-sm font-semibold text-dark-900" : "text-sm text-dark-900"
}

export type TimelineEntry = {
  // Defaults to the position
  key?: string | number
  date: ReactNode
  action: ReactNode
  // Defaults to the last entry
  active?: boolean
  // Lines under the action
  details?: ReactNode
}

// Highlighted entry, else the newest.
export function isActiveEntry(entry: TimelineEntry, index: number, count: number): boolean {
  return entry.active ?? index === count - 1
}

type HistoryTimelineProps = {
  title: string
  entries: TimelineEntry[]
  // Shown instead of empty list
  empty?: ReactNode
}

// Titled timeline, oldest first.
export default function HistoryTimeline({ title: heading, entries, empty }: HistoryTimelineProps) {
  return (
    <section>
      <h2 className={title}>{heading}</h2>
      <div className={timeline.card}>
        {entries.length === 0 && empty ? (
          <p className="text-sm text-dark-600">{empty}</p>
        ) : (
          <ol className={timeline.list}>
            {entries.map((entry, i) => {
              const active = isActiveEntry(entry, i, entries.length)
              return (
                <li key={entry.key ?? i} className={timeline.item}>
                  <div className={timelineDot(active)} aria-hidden="true" />
                  <span className={timelineDate(active)}>{entry.date}</span>
                  <span className={timelineAction(active)}>{entry.action}</span>
                  {entry.details}
                </li>
              )
            })}
          </ol>
        )}
      </div>
    </section>
  )
}
