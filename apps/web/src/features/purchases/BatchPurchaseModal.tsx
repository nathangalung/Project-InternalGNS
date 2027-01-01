import { Link } from "@tanstack/react-router"
import { useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import { useTrailState } from "@/hooks/useNavTrail"
import { todayInJakarta } from "@/lib/date-range"
import { errorMessage } from "@/lib/errors"
import { formatNumber, formatRupiah } from "@/lib/format"
import { toast } from "@/lib/toast"
import { linkAction, ui } from "@/lib/ui"
import { needs } from "./api"
import { useSavePurchase } from "./hooks"
import { costPreview, EXPECTED_BEFORE, formFromNeeds, purchaseInput } from "./purchaseInput"
import { type NeedGroup, needsChanged, poLabel } from "./purchaseNeeds"

const NOT_CHECKED =
  "Kebutuhan terbaru tidak bisa dicek. Tekan Buat Nota sekali lagi kalau tetap mau membeli."

// Long goods lists hide the message.
function reveal(el: HTMLElement | null) {
  el?.scrollIntoView({ block: "nearest" })
}

// An ordered nota per vendor.
export default function BatchPurchaseModal({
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
  const [warning, setWarning] = useState<string | null>(null)
  const [left, setLeft] = useState(groups)
  const [saving, setSaving] = useState(false)
  const save = useSavePurchase()
  const trail = useTrailState()
  const [only] = groups.length === 1 ? groups : []

  async function submit() {
    if (expected !== "" && expected < today) return setError(EXPECTED_BEFORE)
    setError(null)
    setSaving(true)
    const lines = left.flatMap((g) => g.rows)
    const ids = lines.map((n) => n.poItemId)
    // Fresh, another buyer may have ordered.
    const now = await needs({ ids, linkable: 1, limit: 200 }).catch(() => null)
    const ask = now ? needsChanged(lines, now.rows) : NOT_CHECKED
    // The second press confirms.
    if (ask && ask !== warning) {
      setSaving(false)
      return setWarning(ask)
    }
    // In turn, a failure keeps the rest.
    let no = ""
    for (const [i, g] of left.entries()) {
      try {
        const form = { ...formFromNeeds(g.rows, today), expectedDate: expected }
        no = (await save.mutateAsync({ input: purchaseInput(form) })).purchaseNo
      } catch (err) {
        setLeft(left.slice(i))
        setSaving(false)
        const made = i > 0 ? `Sudah ada ${i} nota yang dibuat. ` : ""
        return setError(`${made}Nota ${g.vendorName} gagal: ${errorMessage(err, "Coba lagi.")}`)
      }
    }
    toast.success(only ? `Nota ${no} dibuat.` : `Berhasil membuat ${left.length} nota pembelian.`)
    onDone()
  }

  return (
    <Modal
      title={only ? `Buat Nota ${only.vendorName}?` : `Buat ${left.length} Nota Sekaligus?`}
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
        <p className="m-0 text-sm text-dark-600">
          Dicatat sebagai Dipesan dengan tanggal hari ini. Ongkir, No. Nota dan berkasnya bisa diisi
          saat barang diterima.
        </p>
        {left.map((g) => (
          <section key={g.vendorId} aria-label={g.vendorName} className="text-sm">
            <div className="flex justify-between gap-4 font-semibold">
              <span className="min-w-0 [overflow-wrap:anywhere]">{g.vendorName}</span>
              <span>{formatRupiah(costPreview(formFromNeeds(g.rows, today)).goods)}</span>
            </div>
            <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0 text-dark-600">
              {g.rows.map((n) => (
                <li key={n.poItemId} className="[overflow-wrap:anywhere]">
                  {n.itemName}, {formatNumber(n.needQty)} {n.unitCode} x {formatRupiah(n.unitCost)}
                  <span className="block text-[13px] text-dark-500">{poLabel(n.poNumber)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {only && (
          <p className="m-0 text-sm text-dark-600">
            Notanya sudah ada, atau jumlah dan harganya beda?{" "}
            <Link
              to="/purchases/add"
              search={{ needs: only.rows.map((n) => n.poItemId).join(",") }}
              state={trail}
              className={linkAction}
            >
              Isi Nota Lengkap
            </Link>
          </p>
        )}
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
            <p ref={reveal} id={`${id}-error`} role="alert" className={ui.fieldError}>
              {error}
            </p>
          )}
        </div>
        {warning && (
          <p
            ref={reveal}
            role="alert"
            className="m-0 rounded-md bg-accent-100 p-4 text-sm text-accent-800"
          >
            {warning}
          </p>
        )}
      </div>
    </Modal>
  )
}
