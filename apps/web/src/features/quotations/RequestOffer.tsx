import type { ReactNode } from "react"
import StatusBadge from "@/components/shared/StatusBadge"
import { TONE } from "@/lib/badge-tone"
import { impaLabel } from "@/lib/impa"
import { ui } from "@/lib/ui"

type Side = { impaCode: string; name: ReactNode }

type RequestOfferProps = {
  request: Side
  offer: Side
  // Offer is not what was asked
  differs: boolean
  // Tidak Ditawarkan, shown on the offer
  noOffer?: boolean
  // Table cells instead of a card row
  asCells?: boolean
  // Offer cell only, for billing pages
  hideRequest?: boolean
  // Under the offer, such as its vendor
  offerNote?: ReactNode
}

// A missing code reads "-".
function Line({ side, differs = false }: { side: Side; differs?: boolean }) {
  return (
    <div className="break-words text-sm">
      <div className="flex flex-wrap gap-x-3 text-[13px]">
        <span className="tabular-nums text-dark-600">IMPA {impaLabel(side.impaCode)}</span>
        {differs && <span className="text-accent-800">Berbeda dari permintaan</span>}
      </div>
      <span className="block font-medium text-dark-900">{side.name || "-"}</span>
    </div>
  )
}

// Says when the offer differs.
export default function RequestOffer({
  request,
  offer,
  differs,
  noOffer = false,
  asCells = false,
  hideRequest = false,
  offerNote,
}: RequestOfferProps) {
  const offerBody = (
    <>
      <Line side={offer} differs={differs} />
      {noOffer && (
        <div className="mt-1">
          <StatusBadge {...TONE.gray}>Tidak Ditawarkan</StatusBadge>
        </div>
      )}
      {offerNote}
    </>
  )
  if (asCells) {
    return (
      <>
        {!hideRequest && (
          <td className={ui.td}>
            <Line side={request} />
          </td>
        )}
        <td className={ui.td}>{offerBody}</td>
      </>
    )
  }
  return (
    <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      <div className="min-w-0">
        <div className="text-[13px] font-semibold text-dark-900">Permintaan Klien</div>
        <Line side={request} />
      </div>
      <div className="min-w-0">
        <div className="text-[13px] font-semibold text-dark-900">Penawaran</div>
        {offerBody}
      </div>
    </div>
  )
}
