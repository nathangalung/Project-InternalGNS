import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import { isVersionConflict } from "@/lib/errors"
import { formErrors } from "@/lib/form-errors"
import { formatDate, formatRupiah } from "@/lib/format"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import type { PaymentRow } from "@/types/api"
import Field, { errorProps } from "./Field"
import { useSetWithholdingSlip } from "./hooks"
import SaveFooter from "./SaveFooter"

// The slip often comes later.
export default function WithholdingSlipModal({
  invoiceId,
  payment,
  onClose,
}: {
  invoiceId: number
  payment: PaymentRow
  onClose: () => void
}) {
  const id = useId()
  const [no, setNo] = useState(payment.pphDocNo ?? "")
  const [error, setError] = useState<string>()
  const [banner, setBanner] = useState<string | null>(null)
  const save = useSetWithholdingSlip(invoiceId)

  async function submit() {
    setError(undefined)
    setBanner(null)
    try {
      await save.mutateAsync({
        id: payment.id,
        pphDocNo: no.trim() || undefined,
        rowVersion: payment.rowVersion,
      })
      toast.success("Bukti potong disimpan.")
      onClose()
    } catch (err) {
      if (isVersionConflict(err)) {
        return setBanner("Datanya baru saja diubah orang lain. Tutup, lalu buka lagi.")
      }
      const split = formErrors(err, ["pphDocNo"] as const, "Gagal menyimpan bukti potong.")
      setError(split.fields.pphDocNo)
      setBanner(split.banner)
    }
  }

  return (
    <Modal
      title="Bukti Potong PPh"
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
      <p className="m-0 pb-4 text-sm leading-6 text-dark-600">
        PPh yang dipotong klien{" "}
        <strong className="text-dark-900">{formatRupiah(payment.pphAmount)}</strong>, pembayaran{" "}
        {formatDate(payment.entryDate)}.
      </p>
      <div className={ui.modalSection}>
        <Field id={`${id}-no`} label="No. Bukti Potong" error={error}>
          <input
            {...errorProps(`${id}-no`, error)}
            className={`${ui.fieldInput} font-sans`}
            maxLength={60}
            value={no}
            onChange={(e) => setNo(e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  )
}
