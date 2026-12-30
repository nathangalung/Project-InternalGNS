import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import MoneyInput from "@/components/shared/MoneyInput"
import { todayInJakarta } from "@/lib/date-range"
import { isVersionConflict } from "@/lib/errors"
import { formErrors } from "@/lib/form-errors"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { PayableRow } from "@/types/api"
import Field, { errorProps } from "./Field"
import { type TaxErrors, type TaxForm, taxErrors, taxForm, taxInput } from "./helpers"
import { useSetPurchaseTax } from "./hooks"
import { STALE_BILL } from "./PaymentModal"
import SaveFooter from "./SaveFooter"

const FIELDS = ["ppnAmount", "fakturNo", "fakturDate"] as const

// The vendor's PPN and faktur.
export default function TaxModal({ row, onClose }: { row: PayableRow; onClose: () => void }) {
  const id = useId()
  const [today] = useState(todayInJakarta)
  const [form, setForm] = useState<TaxForm>(() => taxForm(row))
  const [errors, setErrors] = useState<TaxErrors>({})
  const [banner, setBanner] = useState<string | null>(null)
  const save = useSetPurchaseTax()

  function set(key: keyof TaxForm, value: string) {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key]: undefined }))
  }

  async function submit() {
    const found = taxErrors(form, today)
    setErrors(found)
    setBanner(null)
    if (Object.keys(found).length > 0) return
    try {
      await save.mutateAsync({
        id: row.purchaseId,
        input: taxInput(form),
        rowVersion: row.rowVersion,
      })
      toast.success("Faktur pajak disimpan.")
      onClose()
    } catch (err) {
      if (isVersionConflict(err)) return setBanner(STALE_BILL)
      const split = formErrors(err, FIELDS, "Gagal menyimpan faktur pajak.")
      setErrors(split.fields)
      setBanner(split.banner)
    }
  }

  return (
    <Modal
      title="Faktur Pajak Vendor"
      onClose={() => !save.isPending && onClose()}
      footer={
        <SaveFooter
          banner={banner}
          pending={save.isPending}
          onCancel={onClose}
          onSave={() => void submit()}
        />
      }
    >
      <p className="m-0 pb-4 text-sm leading-6 text-[#4A4455]">
        <strong className="text-dark-900">{row.purchaseNo}</strong>, {row.vendorName}. PPN dari
        vendor bisa dikreditkan kalau faktur pajaknya ada, dan tidak masuk harga modal barang.
      </p>
      <div className={ui.modalSection}>
        <Field
          id={`${id}-ppn`}
          label="PPN"
          hint="Ditambahkan ke total yang harus dibayar."
          error={errors.ppnAmount}
        >
          <div className={ui.prefixWrap}>
            <span className={ui.prefixLabel}>Rp</span>
            <MoneyInput
              {...errorProps(`${id}-ppn`, errors.ppnAmount)}
              className={ui.prefixInput}
              placeholder="0"
              value={form.ppnAmount}
              onValueChange={(v) => set("ppnAmount", v)}
            />
          </div>
        </Field>
      </div>
      <div className={`${ui.modalSection} ${ui.row2}`}>
        <Field id={`${id}-no`} label="No. Faktur Pajak" error={errors.fakturNo}>
          <input
            {...errorProps(`${id}-no`, errors.fakturNo)}
            className={`${ui.fieldInput} font-sans`}
            maxLength={40}
            value={form.fakturNo}
            onChange={(e) => set("fakturNo", e.target.value)}
          />
        </Field>
        <Field id={`${id}-day`} label="Tanggal Faktur" error={errors.fakturDate}>
          <input
            {...errorProps(`${id}-day`, errors.fakturDate)}
            type="date"
            max={today}
            className={`${ui.fieldInput} font-sans`}
            value={form.fakturDate}
            onChange={(e) => set("fakturDate", e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  )
}
