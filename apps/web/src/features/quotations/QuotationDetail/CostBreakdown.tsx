import type { ReactNode } from "react"
import { formatRupiah as formatRp } from "@/lib/format"
import { linkAction, ui } from "@/lib/ui"
import type { DiscountLine } from "../discount"
import PpnSwitch from "../PpnSwitch"

interface CostBreakdownProps {
  hasProducts?: boolean
  // Every line, shipping included, before the discount.
  total: number
  // A row per discount step
  discounts: DiscountLine[]
  subTotal: number
  otherTaxBase: number
  ppn12: number
  // False when sold without PPN.
  withPPN?: boolean
  // Editors switch PPN here.
  onPpnChange?: (on: boolean) => void
  // False bills shipping without PPN.
  shippingPpn?: boolean
  // The shipping charge.
  shipping?: number
  // Harga beli of every line
  totalCost?: number
  totalProfit: number
  showProfit?: boolean
  // False for roles seeing no prices.
  showPrices?: boolean
  grandTotal: number
  // Small correction the invoice carries
  rounding?: number
  // Offers Sesuaikan Total
  onAdjust?: () => void
}

function Row({
  label,
  value,
  control,
}: {
  label: string
  value: ReactNode
  // Switch beside the label
  control?: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-6 text-sm">
      <dt className="flex items-center gap-3 text-dark-600">
        {control ? <span>{label}</span> : label}
        {control}
      </dt>
      <dd className="whitespace-nowrap font-medium tabular-nums text-dark-900">{value}</dd>
    </div>
  )
}

// Rows as the PDFs print them.
export default function CostBreakdown({
  hasProducts = true,
  total,
  discounts,
  subTotal,
  otherTaxBase,
  ppn12,
  withPPN = true,
  onPpnChange,
  shippingPpn = true,
  shipping = 0,
  totalCost,
  totalProfit,
  showProfit = true,
  showPrices = true,
  grandTotal,
  rounding = 0,
  onAdjust,
}: CostBreakdownProps) {
  const ppnSwitch = onPpnChange && <PpnSwitch on={withPPN} onChange={onPpnChange} />
  const profitShown = hasProducts && showProfit && showPrices
  const internal = totalCost !== undefined || profitShown
  return (
    <section className="ml-auto w-full max-w-md">
      <h2 className={`${ui.sectionTitle} mb-3`}>Rincian Biaya</h2>
      <div className={ui.panel}>
        {showPrices && (
          <dl className="flex flex-col gap-2">
            {hasProducts && <Row label="Total" value={formatRp(total)} />}
            {hasProducts &&
              discounts.map((d, i) => (
                <Row key={`${i}-${d.label}`} label={d.label} value={`- ${formatRp(d.amount)}`} />
              ))}
            {hasProducts && <Row label="Sub Total" value={formatRp(subTotal)} />}
            {withPPN ? (
              <>
                <Row label="DPP Nilai Lain" value={formatRp(otherTaxBase)} />
                <Row label="PPN 12%" value={formatRp(ppn12)} control={ppnSwitch} />
                {!shippingPpn && shipping > 0 && (
                  <Row label="Ongkir tanpa PPN" value={formatRp(shipping)} />
                )}
              </>
            ) : (
              <Row label="PPN" value="Tanpa PPN" control={ppnSwitch} />
            )}
            {rounding !== 0 && (
              <Row
                label="Pembulatan"
                value={`${rounding < 0 ? "- " : ""}${formatRp(Math.abs(rounding))}`}
              />
            )}
            <div className="mt-1 flex items-baseline justify-between gap-6 border-t border-dark-200 pt-3 font-semibold text-dark-900">
              <dt className="text-sm">Grand Total</dt>
              <dd className="text-lg tabular-nums [overflow-wrap:anywhere]">
                {formatRp(grandTotal)}
              </dd>
            </div>
          </dl>
        )}
        {onAdjust && (
          <div className="mt-1 flex justify-end">
            <button type="button" className={linkAction} onClick={onAdjust}>
              Sesuaikan Total
            </button>
          </div>
        )}
        {/* Our own figures, never printed. */}
        {internal && (
          <dl
            className={`flex flex-col gap-2 ${showPrices ? "-mx-5 mt-5 border-t border-dark-200 px-5 pt-4" : ""}`}
          >
            {totalCost !== undefined && (
              <Row label="Total Harga Beli" value={formatRp(totalCost)} />
            )}
            {profitShown && <Row label="Total Estimasi Profit" value={formatRp(totalProfit)} />}
          </dl>
        )}
      </div>
    </section>
  )
}
