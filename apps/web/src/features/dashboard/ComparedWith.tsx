import { addDays } from "@/lib/date-range"
import { formatDateShort } from "@/lib/format"
import type { Period } from "./helpers"

// Names the span notes compare with.
export default function ComparedWith({
  span,
  moneyWaits = false,
}: {
  span: Period | null
  // Paid figures are not comparable yet
  moneyWaits?: boolean
}) {
  if (!span) return null
  return (
    <p className="m-0 text-[13px] text-dark-600">
      Dibandingkan dengan {formatDateShort(span.from)} sampai{" "}
      {formatDateShort(addDays(span.to, -1))}.
      {moneyWaits &&
        " Pendapatan, pengeluaran, laba dan PPN baru dibandingkan setelah periodenya selesai, karena masih ada invoice yang belum dibayar."}
    </p>
  )
}
