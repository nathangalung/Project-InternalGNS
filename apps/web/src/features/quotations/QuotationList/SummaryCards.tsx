import StatCard, { type StatTone } from "@/components/shared/StatCard"
import { useQuotationStats } from "@/features/quotations/hooks"
import { formatNumber, PENDING_FIGURE } from "@/lib/format"
import { type QuotationStatusLabel, quotationStatusLabel, statTiles } from "../status"

// Tile colour per status.
const TONE: Record<string, StatTone> = {
  draft: "gold",
  sent: "blue",
  revision: "teal",
  accepted: "green",
  rejected: "red",
  cancelled: "gray",
}

// Each card filters its status.
export default function SummaryCards({
  picked,
  onPick,
}: {
  picked: QuotationStatusLabel[]
  onPick: (statuses: QuotationStatusLabel[]) => void
}) {
  const { data } = useQuotationStats()
  const { total, tiles } = statTiles(data)

  return (
    <div className="grid grid-cols-3 gap-3 *:first:max-sm:col-span-3 *:first:sm:max-xl:col-span-2 sm:grid-cols-4 xl:grid-cols-7">
      <StatCard
        label="Total Quotation"
        value={formatNumber(total, PENDING_FIGURE)}
        onClick={() => onPick([])}
      />
      {tiles.map((t) => {
        const label = quotationStatusLabel(t.status)
        const active = picked.length === 1 && picked[0] === label
        return (
          <StatCard
            key={t.status}
            tone={TONE[t.status] ?? "neutral"}
            label={t.label}
            value={formatNumber(t.count, PENDING_FIGURE)}
            onClick={() => onPick(active ? [] : [label])}
            active={active}
          />
        )
      })}
    </div>
  )
}
