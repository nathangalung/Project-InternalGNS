import HistoryTimeline from "@/components/shared/HistoryTimeline"
import { formatDateTime } from "@/lib/format"
import { ui } from "@/lib/ui"
import type { HistoryItem } from "./history"

type HistoryCardProps = {
  items: HistoryItem[]
  onViewProof: (historyId: number) => void
}

// Status timeline, oldest first.
export default function HistoryCard({ items, onViewProof }: HistoryCardProps) {
  return (
    <HistoryTimeline
      title="Riwayat Status"
      entries={items.map((item) => ({
        key: item.id,
        date: [formatDateTime(item.changedAt), item.by].filter(Boolean).join(" · "),
        action: item.action,
        details: (
          <>
            {item.note && (
              <span className="text-sm text-dark-600 [overflow-wrap:anywhere]">
                Alasan: {item.note}
              </span>
            )}
            {item.hasProof && (
              <button
                type="button"
                onClick={() => onViewProof(item.id)}
                className={`${ui.entityLink} self-start text-sm font-semibold`}
              >
                Lihat bukti pembayaran
              </button>
            )}
          </>
        ),
      }))}
    />
  )
}
