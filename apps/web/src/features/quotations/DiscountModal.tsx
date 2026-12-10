import { useEffect, useId, useState } from "react"
import Modal from "@/components/shared/Modal"
import MoneyInput from "@/components/shared/MoneyInput"
import { applyDiscountSteps, formatRupiah, type StepValue, sumRupiah } from "@/lib/format"
import { parsePercent, percentShown } from "@/lib/percent-input"
import { ui } from "@/lib/ui"
import { MAX_DISCOUNT_STEPS, normalizeSteps, STEPS_OVER, stepValueError } from "./discount"

type DiscountModalProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialDiscount: number
  // Stacked steps, else null
  initialSteps?: StepValue[] | null
  // Product gross before the discount
  productTotal?: number
  onSuccess: (discount: number, steps: StepValue[] | null) => void
}

// Typed text per row.
type Row = { key: number; kind: StepValue["kind"]; text: string }

let nextKey = 0

function newRow(kind: StepValue["kind"] = "pct", text = ""): Row {
  nextKey += 1
  return { key: nextKey, kind, text }
}

// Stored discount as editable rows.
function initialRows(pct: number, steps: StepValue[] | null): Row[] {
  if (steps) {
    return steps.map((s) =>
      newRow(s.kind, s.kind === "pct" ? percentShown(s.value) : String(s.value)),
    )
  }
  return [newRow("pct", percentShown(pct))]
}

// Row value or its error.
function readRow(row: Row): { value: number } | { error: string } {
  if (row.kind === "pct") {
    const parsed = parsePercent(row.text)
    if ("error" in parsed) return { error: parsed.error }
    if (parsed.value === null) return { error: "Isi persentase diskon." }
    const err = stepValueError("pct", parsed.value)
    return err ? { error: err } : { value: Number(parsed.value) }
  }
  if (row.text.trim() === "") return { error: "Isi nominal diskon." }
  const err = stepValueError("nominal", row.text)
  return err ? { error: err } : { value: Number(row.text) }
}

export default function DiscountModal({
  open,
  onOpenChange,
  initialDiscount,
  initialSteps = null,
  productTotal = 0,
  onSuccess,
}: DiscountModalProps) {
  const baseId = useId()
  const [rows, setRows] = useState<Row[]>([])

  // Sync rows on open.
  useEffect(() => {
    if (open) setRows(initialRows(initialDiscount, initialSteps))
  }, [open, initialDiscount, initialSteps])

  if (!open) return null

  const read = rows.map(readRow)
  const steps: StepValue[] = []
  rows.forEach((r, i) => {
    const v = read[i]
    if ("value" in v) steps.push({ kind: r.kind, value: v.value })
  })
  const allValid = steps.length === rows.length
  // Amounts once every row reads.
  const amounts = allValid ? applyDiscountSteps(steps, productTotal) : []
  const totalDiscount = sumRupiah(amounts)
  const over = allValid && Math.round(totalDiscount * 100) > Math.round(productTotal * 100)
  const canSave = allValid && !over

  function update(key: number, patch: Partial<Row>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }

  function handleSave() {
    if (!canSave) return
    const { discountPct, discountSteps } = normalizeSteps(steps)
    onSuccess(discountPct, discountSteps)
  }

  return (
    <Modal
      title="Tambah Diskon Pembayaran"
      onClose={() => onOpenChange(false)}
      className="max-w-[min(560px,92vw)]!"
      footer={
        <>
          <button type="button" className={ui.modalCancel} onClick={() => onOpenChange(false)}>
            Batal
          </button>
          <button type="button" className={ui.modalSubmit} onClick={handleSave} disabled={!canSave}>
            Simpan Data
          </button>
        </>
      }
    >
      <div className={ui.modalSection}>
        <div className={ui.modalSectionHeading}>DISKON</div>
        <p className="m-0 text-[12px] text-[#6B7280]">
          Diskon dihitung berurutan. Tiap diskon memotong sisa harga setelah diskon sebelumnya.
        </p>
        {rows.length === 0 && (
          <p className="m-0 text-[12px] text-[#6B7280]">
            Tanpa diskon. Simpan untuk menghapus diskon.
          </p>
        )}
        {rows.map((row, i) => {
          const id = `${baseId}-${row.key}`
          const result = read[i]
          const error = "error" in result ? result.error : null
          return (
            <fieldset
              key={row.key}
              data-testid="discount-step"
              className="m-0 flex flex-col gap-2 rounded-md border border-[#E5E7EB] p-3"
            >
              <legend className="px-1 text-xs font-semibold text-[#374151]">Diskon {i + 1}</legend>
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    ["pct", "Persen"],
                    ["nominal", "Nominal (Rp)"],
                  ] as const
                ).map(([kind, label]) => (
                  <label
                    key={kind}
                    className={`flex flex-1 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-xs font-semibold ${
                      row.kind === kind
                        ? "border-primary-700 bg-primary-50 text-primary-700"
                        : "border-[#E5E7EB] text-[#4B5563]"
                    }`}
                  >
                    <input
                      type="radio"
                      name={`${id}-kind`}
                      value={kind}
                      checked={row.kind === kind}
                      onChange={() => update(row.key, { kind, text: "" })}
                      className="accent-primary-700"
                    />
                    {label}
                  </label>
                ))}
                <button
                  type="button"
                  className={ui.modalCancel}
                  aria-label={`Hapus Diskon ${i + 1}`}
                  onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                >
                  Hapus
                </button>
              </div>
              <div className={ui.field}>
                <label htmlFor={id} className={ui.fieldLabel}>
                  {row.kind === "pct" ? "Persentase Diskon" : "Nominal Diskon"}{" "}
                  <span className="text-primary-700">*</span>
                </label>
                {row.kind === "pct" ? (
                  <input
                    id={id}
                    type="text"
                    inputMode="decimal"
                    placeholder="Contoh 5 atau 2,5"
                    value={row.text}
                    onChange={(e) => update(row.key, { text: e.target.value })}
                    className={`${ui.fieldInput} ${error ? "border-error" : ""}`}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={`${id}-note`}
                  />
                ) : (
                  <MoneyInput
                    id={id}
                    placeholder="Contoh 50.000"
                    value={row.text}
                    onValueChange={(text) => update(row.key, { text })}
                    className={`${ui.fieldInput} ${error ? "border-error" : ""}`}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={`${id}-note`}
                  />
                )}
                <p
                  id={`${id}-note`}
                  className={`m-0 text-[12px] ${error ? "text-error" : "text-[#6B7280]"}`}
                >
                  {error ??
                    (allValid ? `Potongan ${formatRupiah(amounts[i])}` : "Lengkapi diskon lain.")}
                </p>
              </div>
            </fieldset>
          )
        })}
        <button
          type="button"
          className={ui.modalCancel}
          disabled={rows.length >= MAX_DISCOUNT_STEPS}
          onClick={() => setRows((prev) => [...prev, newRow()])}
        >
          Tambah Diskon
        </button>
        {over && <p className="m-0 text-[12px] text-error">{STEPS_OVER}</p>}
        {allValid && !over && rows.length > 0 && (
          <p data-testid="discount-total" className="m-0 text-[12px] text-[#6B7280]">
            Total diskon {formatRupiah(totalDiscount)} dari total produk{" "}
            {formatRupiah(productTotal)}.
          </p>
        )}
      </div>
    </Modal>
  )
}
