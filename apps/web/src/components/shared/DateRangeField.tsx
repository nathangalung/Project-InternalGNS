import { useId } from "react"
import type { DatePreset } from "@/lib/date-range"
import { ui } from "@/lib/ui"

export const DATE_PRESETS: { key: DatePreset; label: string }[] = [
  { key: "all", label: "Semua" },
  { key: "today", label: "Hari Ini" },
  { key: "last-7-days", label: "7 Hari Terakhir" },
  { key: "last-30-days", label: "30 Hari Terakhir" },
  { key: "custom", label: "Kustom" },
]

type DateInputProps = {
  value: string
  onChange: (next: string) => void
  label: string
}

// Hidden picker, clickable field.
const pickerCls =
  "[&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-0 [&::-webkit-clear-button]:hidden [&::-webkit-inner-spin-button]:hidden"

const inputCls = `${ui.fieldInput} cursor-pointer appearance-none pl-10 ${pickerCls}`

const iconCls =
  "pointer-events-none absolute top-1/2 left-3.5 [transform:translateY(-50%)] text-dark-500"

// Date input with calendar icon.
export function DateInput({ value, onChange, label }: DateInputProps) {
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className={ui.fieldLabel}>
        {label}
      </label>
      <div className="relative">
        <span className={iconCls}>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="4" width="18" height="18" rx="2" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="3" y1="10" x2="21" y2="10" />
          </svg>
        </span>
        <input
          id={id}
          type="date"
          className={inputCls}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    </div>
  )
}
