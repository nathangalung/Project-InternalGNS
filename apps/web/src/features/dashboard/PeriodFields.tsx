import { useEffect, useState } from "react"
import { DateInput } from "@/components/shared/DateRangeField"
import { rangeError } from "@/lib/date-range"
import { ui } from "@/lib/ui"
import { type DayRange, isRange } from "./period"

// First and last day, applied at once.
export default function PeriodFields({
  range,
  onChange,
}: {
  range: DayRange
  onChange: (next: DayRange) => void
}) {
  const { from, to } = range
  const [typed, setTyped] = useState(range)
  // Back brings its own days.
  useEffect(() => setTyped({ from, to }), [from, to])
  function change(next: DayRange) {
    setTyped(next)
    if (isRange(next)) onChange(next)
  }
  const error = isRange(typed)
    ? null
    : (rangeError(typed.from, typed.to) ?? "Isi tanggal mulai dan tanggal selesai.")
  return (
    <div className="max-sm:w-full">
      <fieldset
        aria-label="Rentang Tanggal"
        className="m-0 grid min-w-0 grid-cols-2 gap-3 border-0 p-0"
      >
        <DateInput
          label="Tanggal Mulai"
          value={typed.from}
          onChange={(v) => change({ ...typed, from: v })}
        />
        <DateInput
          label="Tanggal Selesai"
          value={typed.to}
          onChange={(v) => change({ ...typed, to: v })}
        />
      </fieldset>
      {error && <p className={`mt-2 ${ui.fieldError}`}>{error}</p>}
    </div>
  )
}
