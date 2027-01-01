import type { ReactNode } from "react"
import { ui } from "@/lib/ui"

export type StatTone = "neutral" | "blue" | "green" | "gold" | "red" | "teal" | "gray"

type StatCardProps = {
  label: string
  value: ReactNode
  // Change from the span before.
  note?: string
  tone?: StatTone
  onClick?: () => void
  // Its filter is applied.
  active?: boolean
}

// Matches the badge in the table.
const DOT: Record<StatTone, string> = {
  neutral: "",
  blue: "bg-blue-600",
  green: "bg-emerald-600",
  gold: "bg-accent-400",
  red: "bg-red-600",
  teal: "bg-cyan-600",
  gray: "bg-dark-400",
}

const BASE = "flex min-w-0 flex-col rounded-lg border bg-white px-4 py-3 text-left"

// A labelled figure, maybe a filter.
export default function StatCard({
  label,
  value,
  note,
  tone = "neutral",
  onClick,
  active,
}: StatCardProps) {
  const body = (
    <>
      <span className="flex items-start gap-2 text-[13px] font-medium text-dark-600">
        {tone !== "neutral" && (
          <span
            aria-hidden="true"
            className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[tone]}`}
          />
        )}
        {label}
      </span>
      <span className="mt-auto pt-1 text-xl font-semibold tabular-nums text-dark-900 [overflow-wrap:anywhere]">
        {value}
      </span>
      {note && <span className="pt-0.5 text-[13px] text-dark-600">{note}</span>}
    </>
  )
  if (!onClick) return <div className={`${BASE} border-dark-200`}>{body}</div>
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`${BASE} transition-colors ${ui.focusRing} ${
        active
          ? "border-primary-900 ring-1 ring-primary-900"
          : "border-dark-200 hover:border-dark-400"
      }`}
    >
      {body}
    </button>
  )
}
