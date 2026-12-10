import StatCard, { type StatTone } from "@/components/shared/StatCard"
import { useQuotationStats } from "@/features/quotations/hooks"
import { formatNumber, PENDING_FIGURE } from "@/lib/format"
import { statTiles } from "../status"

// Tile colour per status.
const TONE: Record<string, StatTone> = {
  draft: "gold",
  sent: "blue",
  accepted: "green",
  rejected: "red",
}

// Follows server stats, zero counts included.
export default function SummaryCards() {
  const { data } = useQuotationStats()
  const { total, tiles } = statTiles(data)

  return (
    <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
      <StatCard tone="violet" label="Total Quotation" value={formatNumber(total, PENDING_FIGURE)} />
      {tiles.map((t) => (
        <StatCard
          key={t.status}
          tone={TONE[t.status] ?? "neutral"}
          label={t.label}
          value={formatNumber(t.count, PENDING_FIGURE)}
        />
      ))}
    </div>
  )
}
