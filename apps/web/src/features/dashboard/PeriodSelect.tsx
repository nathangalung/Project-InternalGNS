import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { yearInJakarta } from "@/lib/date-range"
import { type DashboardFilterValues, EARLIEST_YEAR, MONTH_LABELS } from "./period"

type Option = { value: number | "all"; label: string }

const MONTHS: Option[] = [
  { value: "all", label: "Semua Bulan" },
  ...MONTH_LABELS.map((label, value) => ({ value, label })),
]

// Newest year first, then all time.
function yearOptions(): Option[] {
  const now = yearInJakarta()
  const years = Array.from({ length: now - EARLIEST_YEAR + 1 }, (_, i) => now - i)
  return [
    ...years.map((y) => ({ value: y, label: String(y) })),
    { value: "all", label: "Semua Tahun" },
  ]
}

// Year and month, applied at once.
export default function PeriodSelect({
  value,
  onChange,
}: {
  value: DashboardFilterValues | null
  onChange: (next: DashboardFilterValues | null) => void
}) {
  return (
    <>
      <Picker
        label="Tahun"
        options={yearOptions()}
        value={value?.year ?? "all"}
        onPick={(y) => onChange(y === "all" ? null : { year: y, month: value?.month ?? null })}
      />
      <Picker
        label="Bulan"
        options={MONTHS}
        value={value?.month ?? "all"}
        disabled={!value}
        onPick={(m) => value && onChange({ year: value.year, month: m === "all" ? null : m })}
      />
    </>
  )
}

function Picker({
  label,
  options,
  value,
  disabled,
  onPick,
}: {
  label: string
  options: Option[]
  value: Option["value"]
  disabled?: boolean
  onPick: (value: Option["value"]) => void
}) {
  return (
    <Select<Option["value"]>
      modal={false}
      items={options}
      value={value}
      disabled={disabled}
      onValueChange={(v) => {
        if (v !== null) onPick(v)
      }}
    >
      <SelectTrigger aria-label={label} className="w-36">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
