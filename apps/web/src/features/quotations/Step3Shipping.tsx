import { useId } from "react"
import MoneyInput from "@/components/shared/MoneyInput"
import { optionalCls } from "@/features/clients/ClientAdd/clientAddForm"
import { ui } from "@/lib/ui"
import { optionalAddressError } from "@/lib/validation"
import PpnSwitch from "./PpnSwitch"
import { daysError } from "./wizard"
import { wizardClasses } from "./wizard-styles"

type Step3ShippingProps = {
  shippingAddress: string
  setShippingAddress: (s: string) => void
  shippingTime: string
  setShippingTime: (s: string) => void
  shippingCost: string
  setShippingCost: (s: string) => void
  // Empty or valid, address is optional
  isAddressValid: boolean
  // A PO in progress asks for it
  addressRequired?: boolean
  isShippingTimeFilled: boolean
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

const inputCls = `${ui.fieldInput} ${ui.disabledField}`
const hintCls = "mt-1 block text-[13px]"

export default function Step3Shipping({
  shippingAddress,
  setShippingAddress,
  shippingTime,
  setShippingTime,
  shippingCost,
  setShippingCost,
  isAddressValid,
  isShippingTimeFilled,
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
    <div className={wizardClasses.stepContent}>
      <h2 className={ui.sectionTitle}>Detail Pengiriman</h2>

      <div className={`${ui.panel} flex flex-col gap-5`}>
        <div>
          <label htmlFor={`${id}-address`} className={`${ui.fieldLabel} mb-2 block`}>
            Alamat Lengkap{" "}
            {addressRequired ? (
              <span className="text-error">*</span>
            ) : (
              <span className={optionalCls}>(Opsional)</span>
            )}
          </label>
          <textarea
            id={`${id}-address`}
            aria-invalid={addressError ? true : undefined}
            aria-describedby={`${id}-address-hint`}
            placeholder="Masukkan alamat pengiriman secara detail (min. 10 karakter)..."
            value={shippingAddress}
            onChange={(e) => setShippingAddress(e.target.value)}
            disabled={readOnly}
            className={`${inputCls} min-h-[100px] resize-y font-sans`}
          />
          {addressError ? (
            <span id={`${id}-address-hint`} className={`${hintCls} text-error`}>
              {addressError}
            </span>
          ) : (
            <span id={`${id}-address-hint`} className={`${hintCls} text-dark-600`}>
              {addressRequired
                ? "Wajib diisi selama PO diproses"
                : "Wajib diisi sebelum PO diproses"}
            </span>
          )}
        </div>

        <div className={ui.row2}>
          <div className={`transition-opacity duration-200 ${isAddressValid ? "" : "opacity-60"}`}>
            <label htmlFor={`${id}-days`} className={`${ui.fieldLabel} mb-2 block`}>
              Waktu Pengiriman (Hari) <span className="text-error">*</span>
            </label>
            <input
              id={`${id}-days`}
              type="number"
              min={1}
              max={365}
              placeholder="Masukkan jumlah hari setelah PO diterima"
              value={shippingTime}
              onChange={(e) => setShippingTime(e.target.value)}
              disabled={readOnly || !isAddressValid}
              aria-invalid={timeError ? true : undefined}
              aria-describedby={timeError ? `${id}-days-error` : undefined}
              className={inputCls}
            />
            {timeError && (
              <span id={`${id}-days-error`} className={`${hintCls} text-error`}>
                {timeError}
              </span>
            )}
          </div>

          {pricing && (
            <div
              className={`transition-opacity duration-200 ${isShippingTimeFilled ? "" : "opacity-60"}`}
            >
              <label htmlFor={`${id}-cost`} className={`${ui.fieldLabel} mb-2 block`}>
                Biaya Pengiriman <span className="text-error">*</span>
              </label>
              <MoneyInput
                id={`${id}-cost`}
                placeholder="Contoh: 3.570.000"
                value={shippingCost}
                onValueChange={setShippingCost}
                disabled={readOnly || !isShippingTimeFilled}
                className={inputCls}
              />
              {withPPN && setShippingPpn && (
                <div className="mt-3 flex items-center gap-3">
                  <PpnSwitch
                    on={shippingPpn}
                    onChange={setShippingPpn}
                    disabled={readOnly}
                    label="Ongkir Kena PPN"
                    id={`${id}-shipping-ppn`}
                  />
                  <label
                    htmlFor={`${id}-shipping-ppn`}
                    className="cursor-pointer text-sm font-medium text-dark-900"
                  >
                    Ongkir Kena PPN
                  </label>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
