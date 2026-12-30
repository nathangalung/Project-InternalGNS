import { useId } from "react"
import MoneyInput from "@/components/shared/MoneyInput"
import { optionalCls } from "@/features/clients/ClientAdd/helpers"
import { ui } from "@/lib/ui"
import { optionalAddressError } from "@/lib/validation"
import PpnSwitch from "./PpnSwitch"
import { daysError } from "./wizard"
import { qe, qep } from "./wizard-styles"

type Step3ShippingProps = {
  shippingAddress: string
  setShippingAddress: (s: string) => void
  shippingTime: string
  setShippingTime: (s: string) => void
  shippingCost: string
  setShippingCost: (s: string) => void
  // Empty or valid, address is optional
  isAlamatOk: boolean
  // A PO in progress asks for it
  addressRequired?: boolean
  isWaktuFilled: boolean
  formatRp: (n: number) => string
  // Another user holds the header
  readOnly?: boolean
  // False for non-pricing roles.
  pricing?: boolean
  // The document carries PPN.
  withPPN?: boolean
  shippingPpn?: boolean
  // Absent when not this page's choice.
  setShippingPpn?: (on: boolean) => void
}

const fieldLabel = "mb-2 block text-[11px] font-bold uppercase tracking-[0.5px] text-[#4B5563]"
const fieldInput = `box-border w-full rounded-md border border-transparent bg-dark-200 p-4 text-sm text-[#111827] outline-none ${ui.fieldFocus} disabled:cursor-not-allowed disabled:bg-[#F7F7F8] disabled:opacity-60`

export default function Step3Shipping({
  shippingAddress,
  setShippingAddress,
  shippingTime,
  setShippingTime,
  shippingCost,
  setShippingCost,
  isAlamatOk,
  isWaktuFilled,
  formatRp,
  addressRequired = false,
  readOnly = false,
  pricing = true,
  withPPN = true,
  shippingPpn = true,
  setShippingPpn,
}: Step3ShippingProps) {
  const id = useId()
  const addressError = optionalAddressError(shippingAddress)
  const timeError = daysError(shippingTime)

  return (
    <div className={qe.stepContent}>
      <div className={qe.sectionHeader}>
        <div>
          <h2 className={qe.sectionTitle}>Detail Pengiriman</h2>
          <p className={qe.sectionDesc}>Isi informasi pengiriman barang ke klien.</p>
        </div>
      </div>

      <div className="flex flex-col gap-6">
        <div>
          <label htmlFor={`${id}-alamat`} className={fieldLabel}>
            Alamat Lengkap{" "}
            {addressRequired ? (
              <span className="text-error">*</span>
            ) : (
              <span className={optionalCls}>(Opsional)</span>
            )}
          </label>
          <textarea
            id={`${id}-alamat`}
            aria-invalid={addressError ? true : undefined}
            aria-describedby={`${id}-alamat-hint`}
            placeholder="Masukkan alamat pengiriman secara detail (min. 10 karakter)..."
            value={shippingAddress}
            onChange={(e) => setShippingAddress(e.target.value)}
            disabled={readOnly}
            className={`${fieldInput} min-h-[100px] resize-y font-sans`}
          />
          {addressError ? (
            <span id={`${id}-alamat-hint`} className="mt-1 block text-xs text-error">
              {addressError}
            </span>
          ) : (
            <span id={`${id}-alamat-hint`} className="mt-1 block text-xs text-dark-600">
              {addressRequired
                ? "Wajib diisi selama PO diproses"
                : "Wajib diisi sebelum PO diproses"}
            </span>
          )}
        </div>

        <div className={`transition-opacity duration-200 ${isAlamatOk ? "" : "opacity-60"}`}>
          <label htmlFor={`${id}-waktu`} className={fieldLabel}>
            Waktu Pengiriman (Hari) <span className="text-error">*</span>
          </label>
          <input
            id={`${id}-waktu`}
            type="number"
            min={1}
            max={365}
            placeholder="Masukkan jumlah hari kerja setelah PO diterima..."
            value={shippingTime}
            onChange={(e) => setShippingTime(e.target.value)}
            disabled={readOnly || !isAlamatOk}
            aria-invalid={timeError ? true : undefined}
            aria-describedby={timeError ? `${id}-waktu-error` : undefined}
            className={fieldInput}
          />
          {timeError && (
            <span id={`${id}-waktu-error`} className="mt-1 block text-xs text-error">
              {timeError}
            </span>
          )}
        </div>

        {pricing && (
          <div className={`transition-opacity duration-200 ${isWaktuFilled ? "" : "opacity-60"}`}>
            <label htmlFor={`${id}-biaya`} className={fieldLabel}>
              Biaya Pengiriman <span className="text-error">*</span>
            </label>
            <MoneyInput
              id={`${id}-biaya`}
              placeholder="Contoh: 3.570.000"
              value={shippingCost}
              onValueChange={setShippingCost}
              disabled={readOnly || !isWaktuFilled}
              className={fieldInput}
            />
            {withPPN && setShippingPpn && (
              <div className="mt-3 flex items-center gap-3">
                <PpnSwitch
                  on={shippingPpn}
                  onChange={setShippingPpn}
                  disabled={readOnly}
                  label="Ongkir Kena PPN"
                  id={`${id}-ongkir-ppn`}
                />
                <label
                  htmlFor={`${id}-ongkir-ppn`}
                  className="cursor-pointer text-xs font-semibold text-[#4B5563]"
                >
                  Ongkir Kena PPN
                </label>
              </div>
            )}
          </div>
        )}
      </div>

      {pricing && (
        <div className={qep.summaryCard}>
          <h3 className={qep.summaryTitle}>Ringkasan Pengiriman</h3>
          <div className={qep.summaryRow}>
            <span className={qep.summaryLabel}>TOTAL PENGIRIMAN</span>
            <span className={qep.summaryValueGrand}>{formatRp(Number(shippingCost) || 0)}</span>
          </div>
        </div>
      )}
    </div>
  )
}
