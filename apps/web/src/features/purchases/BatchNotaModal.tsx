import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import { todayInJakarta } from "@/lib/date-range"
import { errorMessage } from "@/lib/errors"
import { formatRupiah } from "@/lib/format"
import { toast } from "@/lib/toast"
import { ui } from "@/lib/ui"
import { EXPECTED_BEFORE, formFromNeeds, type NeedGroup, preview, purchaseInput } from "./helpers"
import { useSavePurchase } from "./hooks"

// One ordered nota per vendor.
export default function BatchNotaModal({
  groups,
  onDone,
  onClose,
}: {
  groups: NeedGroup[]
  onDone: () => void
  onClose: () => void
}) {
  const id = useId()
  const today = todayInJakarta()
  const [expected, setExpected] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [left, setLeft] = useState(groups)
  const [saving, setSaving] = useState(false)
  const save = useSavePurchase()

  async function submit() {
    if (expected !== "" && expected < today) return setError(EXPECTED_BEFORE)
    setError(null)
    setSaving(true)
    // One by one, a failure keeps the rest.
    for (const [i, g] of left.entries()) {
      try {
        const form = { ...formFromNeeds(g.rows, today), expectedDate: expected }
        await save.mutateAsync({ input: purchaseInput(form, false) })
      } catch (err) {
        setLeft(left.slice(i))
        setSaving(false)
        const made = i > 0 ? `${i} nota sudah dibuat. ` : ""
        return setError(`${made}Nota ${g.vendorName} gagal: ${errorMessage(err, "Coba lagi.")}`)
      }
    }
    toast.success(`${left.length} nota pembelian dibuat.`)
    onDone()
  }

  return (
    <Modal
      title={`Buat ${left.length} Nota Sekaligus?`}
      onClose={() => !saving && onClose()}
      footer={
        <>
          <button type="button" className={ui.modalCancel} onClick={onClose} disabled={saving}>
            Batal
          </button>
          <button
            type="button"
            className={ui.modalSubmit}
            onClick={() => void submit()}
            disabled={saving}
          >
            {saving ? "Menyimpan..." : "Buat Nota"}
          </button>
        </>
      }
    >
      <div className={ui.modalSection}>
        <p className="m-0 text-sm text-[#4A4455]">
          Semua dicatat sebagai Dipesan dengan tanggal hari ini. Ongkir, No. Nota dan berkasnya bisa
          diisi belakangan di tiap nota.
        </p>
        <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
          {left.map((g) => (
            <li key={g.vendorId} className="flex justify-between gap-4">
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {g.vendorName}, {g.rows.length} barang
              </span>
              <span className="font-semibold">
                {formatRupiah(preview(formFromNeeds(g.rows, today)).goods)}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className={ui.modalSection}>
        <div className={ui.field}>
          <label htmlFor={`${id}-expected`} className={ui.fieldLabel}>
            Perkiraan Tiba
          </label>
          <input
            id={`${id}-expected`}
            type="date"
            min={today}
            className={`${ui.fieldInput} font-sans`}
            value={expected}
            onChange={(e) => {
              setExpected(e.target.value)
              setError(null)
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
          />
          {error && (
            <p id={`${id}-error`} role="alert" className={ui.fieldError}>
              {error}
            </p>
          )}
        </div>
      </div>
    </Modal>
  )
}
