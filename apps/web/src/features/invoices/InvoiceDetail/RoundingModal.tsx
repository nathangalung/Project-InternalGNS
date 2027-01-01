import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import MoneyInput from "@/components/shared/MoneyInput"
import Field, { errorProps } from "@/features/ledger/Field"
import SaveFooter from "@/features/ledger/SaveFooter"
import { isVersionConflict } from "@/lib/errors"
import { formErrors } from "@/lib/form-errors"
import { formatRupiah, toNum } from "@/lib/format"
import { moneyFromStored } from "@/lib/money-input"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { InvoiceDetail } from "@/types/api"
import { useUpdateInvoiceRounding } from "../hooks"
import { roundingProblem } from "./rounding"

// Sesuaikan Total, same invoice number.
export default function RoundingModal({
  inv: live,
  onClose,
}: {
  inv: InvoiceDetail
  onClose: () => void
}) {
  const id = useId()
  // As opened, like the total
  const [inv] = useState(live)
  const [total, setTotal] = useState(() => moneyFromStored(inv.total ?? "0"))
  const [error, setError] = useState<string>()
  const [banner, setBanner] = useState<string | null>(null)
  const save = useUpdateInvoiceRounding()

  async function submit() {
    const found = roundingProblem(inv, total)
    setError(found ?? undefined)
    setBanner(null)
    if (found) return
    try {
      await save.mutateAsync({ id: inv.id, total, rowVersion: inv.rowVersion })
      toast.success("Total invoice disesuaikan.")
      onClose()
    } catch (err) {
      if (isVersionConflict(err)) {
        return setBanner(
          "Invoice ini baru saja berubah. Tutup lalu buka lagi untuk melihat yang terbaru.",
        )
      }
      const split = formErrors(err, ["total"], "Gagal menyesuaikan total.")
      setError(split.fields.total)
      setBanner(split.banner)
    }
  }

  return (
    <Modal
      title="Sesuaikan Total"
      onClose={() => !save.isPending && onClose()}
      className="max-w-[min(520px,92vw)]!"
      footer={
        <SaveFooter
          banner={banner}
          pending={save.isPending}
          onCancel={onClose}
          onSave={() => void submit()}
        />
      }
    >
      <p className="m-0 pb-4 text-sm leading-6 text-dark-600">
        Untuk beda pembulatan dengan hitungan klien atau faktur pajak. Nomor invoice tetap sama, dan
        faktur di Coretax tidak berubah. Total asli{" "}
        <strong className="text-dark-900">
          {formatRupiah(toNum(inv.total) - toNum(inv.rounding))}
        </strong>
        .
      </p>
      <div className={ui.modalSection}>
        <Field
          id={`${id}-total`}
          label="Total yang Benar"
          required
          hint="Selisihnya harus di bawah Rp1.000."
          error={error}
        >
          <div className={ui.prefixWrap}>
            <span className={ui.prefixLabel}>Rp</span>
            <MoneyInput
              {...errorProps(`${id}-total`, error)}
              className={ui.prefixInput}
              value={total}
              onValueChange={(v) => {
                setTotal(v)
                setError(undefined)
              }}
            />
          </div>
        </Field>
      </div>
    </Modal>
  )
}
