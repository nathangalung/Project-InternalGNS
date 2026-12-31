import { formatRupiah as formatRp } from "@/lib/format"
import { linkAction, totalFigure } from "@/lib/ui"
import type { DiscountLine } from "../discount"
import { qe } from "../wizard-styles"

interface CostBreakdownProps {
  hasProducts: boolean
  // Every line, shipping included, before the discount.
  total: number
  // One row per discount step
  discounts: DiscountLine[]
  subTotal: number
  dppNilaiLain: number
  ppn12: number
  // False when sold without PPN.
  withPPN?: boolean
  // False bills shipping without PPN.
  shippingPpn?: boolean
  // The shipping charge.
  shipping?: number
  totalProfit: number
  showProfit?: boolean
  grandTotal: number
  // Small correction the invoice carries
  rounding?: number
  // Offers Sesuaikan Total
  onAdjust?: () => void
}

const row = "flex justify-between text-xs text-[#4B5563]"
const rowValue = "font-semibold text-[#111827]"

// Rows as the PDFs print them.
export default function CostBreakdown({
  hasProducts,
  total,
  discounts,
  subTotal,
  dppNilaiLain,
  ppn12,
  withPPN = true,
  shippingPpn = true,
  shipping = 0,
  totalProfit,
  showProfit = true,
  grandTotal,
  rounding = 0,
  onAdjust,
}: CostBreakdownProps) {
  return (
    <div>
      <h2 className={`${qe.sectionTitle} mb-3`}>Rincian Biaya</h2>
      <div className="rounded-lg border border-[rgba(204,195,216,0.1)] bg-dark-50 p-6">
        <div className="mb-5 flex flex-col gap-3">
          {hasProducts && (
            <div className={row}>
              <span>Total</span>
              <span className={rowValue}>{formatRp(total)}</span>
            </div>
          )}
          {hasProducts &&
            discounts.map((d, i) => (
              <div key={`${i}-${d.label}`} className={row}>
                <span>{d.label}</span>
                <span className="font-semibold text-[#10B981]">- {formatRp(d.amount)}</span>
              </div>
            ))}
          {hasProducts && (
            <div className={row}>
              <span>Sub Total</span>
              <span className={rowValue}>{formatRp(subTotal)}</span>
            </div>
          )}
          {withPPN ? (
            <>
              <div className={row}>
                <span>DPP Nilai Lain</span>
                <span className={rowValue}>{formatRp(dppNilaiLain)}</span>
              </div>
              <div className={row}>
                <span>PPN 12%</span>
                <span className={rowValue}>{formatRp(ppn12)}</span>
              </div>
              {!shippingPpn && shipping > 0 && (
                <div className={row}>
                  <span>Ongkir tanpa PPN</span>
                  <span>{formatRp(shipping)}</span>
                </div>
              )}
            </>
          ) : (
            <div className={row}>
              <span>PPN</span>
              <span className={rowValue}>Tanpa PPN</span>
            </div>
          )}
          {rounding !== 0 && (
            <div className={row}>
              <span>Pembulatan</span>
              <span className={rowValue}>
                {rounding < 0 ? "- " : ""}
                {formatRp(Math.abs(rounding))}
              </span>
            </div>
          )}
        </div>

        <div className="mb-4 h-px bg-[#E5E7EB]" />

        {hasProducts && showProfit && (
          <div className="mb-5 flex justify-between text-[11px] font-bold text-[#6B7280]">
            <span className="uppercase">Total Estimasi Profit</span>
            <span className="text-xs text-primary-700">{formatRp(totalProfit)}</span>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] font-bold uppercase tracking-[1px] text-[#6B7280]">
            Grand Total
          </span>
          <span className={totalFigure}>{formatRp(grandTotal)}</span>
          {onAdjust && (
            <button type="button" className={`${linkAction} self-start`} onClick={onAdjust}>
              Sesuaikan Total
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
