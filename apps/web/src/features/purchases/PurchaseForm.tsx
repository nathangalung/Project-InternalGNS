import { useId, useRef, useState } from "react"
import LoadError from "@/components/shared/LoadError"
import LoadingState from "@/components/shared/LoadingState"
import MoneyInput from "@/components/shared/MoneyInput"
import NavTrail from "@/components/shared/NavTrail"
import NotFoundState from "@/components/shared/NotFoundState"
import RouteErrorFallback from "@/components/shared/RouteErrorFallback"
import { useNavTrail } from "@/hooks/useNavTrail"
import { todayInJakarta } from "@/lib/date-range"
import { isMissing } from "@/lib/errors"
import { formatRupiah } from "@/lib/format"
import { listCrumb, pageCrumb } from "@/lib/nav-trail"
import { ui } from "@/lib/ui"
import type { PurchaseRow } from "@/types/api"
import {
  emptyLine,
  emptyPurchaseForm,
  formFromNeeds,
  formFromPurchase,
  hasErrors,
  type LineField,
  type LineForm,
  type PurchaseErrors,
  type PurchaseForm as PurchaseFormState,
  preview,
  purchaseErrors,
  purchaseInput,
  qtyShown,
  qtyTyped,
  serverErrors,
  untukOptions,
} from "./helpers"
import { useNeeds, usePurchase, useSavePurchase } from "./hooks"
import { ItemPicker, UnitPicker, VendorPicker } from "./Pickers"

export type PurchaseFormProps = {
  // Absent when adding
  purchaseId?: number
  // Prefill from one PO
  poId?: number
  // Prefill from Perlu Dibeli
  needIds?: number[]
}

const listFallback = [listCrumb("/purchases")]

// Loads the editor's start.
export default function PurchaseForm({ purchaseId, poId, needIds = [] }: PurchaseFormProps) {
  const stored = usePurchase(purchaseId)
  const prefill = useNeeds(
    !purchaseId && (poId || needIds.length > 0)
      ? poId
        ? { poId, linkable: 1, limit: 200 }
        : { ids: needIds, limit: 200 }
      : null,
  )

  if (purchaseId) {
    const p = stored.data
    if (!p) {
      if (stored.isLoading) return <LoadingState label="Memuat pembelian…" />
      if (stored.error && !isMissing(stored.error)) {
        return <RouteErrorFallback error={stored.error} reset={() => void stored.refetch()} />
      }
      return <NotFoundState title="Pembelian Tidak Ditemukan" size="page" />
    }
    return <Editor key={p.rowVersion} stored={p} initial={formFromPurchase(p)} />
  }
  if (poId || needIds.length > 0) {
    if (prefill.isLoading) return <LoadingState label="Memuat kebutuhan PO…" />
    if (prefill.isError) {
      return (
        <LoadError
          message="Gagal memuat kebutuhan PO."
          onRetry={() => void prefill.refetch()}
          retrying={prefill.isFetching}
        />
      )
    }
  }
  const today = todayInJakarta()
  const needs = prefill.data?.rows ?? []
  return (
    <Editor initial={needs.length > 0 ? formFromNeeds(needs, today) : emptyPurchaseForm(today)} />
  )
}

type EditorProps = { stored?: PurchaseRow; initial: PurchaseFormState }

const fieldError = "text-[12px] text-error"
const cellInput = `${ui.fieldInput} min-h-10 font-sans text-sm`
// Room for the clear button
const pickerInput = `${cellInput} pr-9!`

function Editor({ stored, initial }: EditorProps) {
  const id = useId()
  const nextKey = useRef(0)
  const [form, setForm] = useState(initial)
  const [errors, setErrors] = useState<PurchaseErrors>({ fields: {}, lines: {} })
  const [banner, setBanner] = useState<string | null>(null)
  const save = useSavePurchase()
  const detail = stored && pageCrumb(`/purchases/${stored.id}`, `Pembelian ${stored.purchaseNo}`)
  const fallback = detail ? [...listFallback, detail] : listFallback
  const nav = useNavTrail(fallback)
  const cost = preview(form)

  if (stored && stored.status !== "ordered") {
    return (
      <NotFoundState
        title="Pembelian Tidak Dapat Diubah"
        description="Pembelian yang sudah diterima atau dibatalkan tidak dapat diubah."
        size="page"
      />
    )
  }

  function set<K extends keyof PurchaseFormState>(key: K, value: PurchaseFormState[K]) {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, fields: { ...e.fields, [key]: undefined } }))
  }

  function setLine(i: number, patch: Partial<LineForm>, cleared: LineField[]) {
    setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }))
    setErrors((e) => {
      const line = { ...e.lines[i] }
      for (const k of cleared) delete line[k]
      return { fields: { ...e.fields, lines: undefined }, lines: { ...e.lines, [i]: line } }
    })
  }

  function addLine() {
    nextKey.current += 1
    setForm((f) => ({ ...f, lines: [...f.lines, emptyLine(`baru-${nextKey.current}`)] }))
    setErrors((e) => ({ ...e, fields: { ...e.fields, lines: undefined } }))
  }

  function removeLine(i: number) {
    setForm((f) => ({ ...f, lines: f.lines.filter((_, j) => j !== i) }))
    setErrors({ fields: {}, lines: {} })
  }

  async function submit(receive: boolean) {
    const found = purchaseErrors(form)
    setErrors(found)
    setBanner(null)
    if (hasErrors(found)) return
    const input = purchaseInput(form, receive)
    try {
      const saved = await save.mutateAsync(
        stored ? { id: stored.id, rowVersion: stored.rowVersion, input } : { input },
      )
      nav.leaveTo(pageCrumb(`/purchases/${saved.id}`, `Pembelian ${saved.purchaseNo}`))
    } catch (err) {
      const split = serverErrors(err)
      setErrors({ fields: split.fields, lines: split.lines })
      setBanner(split.banner)
    }
  }

  const title = stored ? `Ubah Pembelian ${stored.purchaseNo}` : "Tambah Pembelian"
  const err = errors.fields
  const described = (key: string, on: unknown) => (on ? `${id}-${key}-error` : undefined)

  return (
    <div className={ui.pageContent}>
      <NavTrail current={title} fallback={fallback} />
      <h1 className={ui.pageTitle}>{title}</h1>

      <section className={`${ui.panel} flex flex-col gap-4`} aria-label="Data Nota">
        <div className={ui.row2}>
          <div className={ui.field}>
            <label htmlFor={`${id}-vendor`} className={ui.fieldLabel}>
              Vendor <span className="text-primary-700">*</span>
            </label>
            <VendorPicker
              value={form.vendorId ? { id: form.vendorId, name: form.vendorName } : null}
              onPick={(v) => {
                setForm((f) => ({ ...f, vendorId: v?.id ?? null, vendorName: v?.name ?? "" }))
                setErrors((e) => ({ ...e, fields: { ...e.fields, vendorId: undefined } }))
              }}
              inputId={`${id}-vendor`}
              invalid={!!err.vendorId}
              describedBy={described("vendor", err.vendorId)}
              className={`${ui.fieldInput} font-sans`}
            />
            {err.vendorId && (
              <p id={`${id}-vendor-error`} className={fieldError}>
                {err.vendorId}
              </p>
            )}
          </div>
          <div className={ui.field}>
            <label htmlFor={`${id}-date`} className={ui.fieldLabel}>
              Tanggal Pembelian <span className="text-primary-700">*</span>
            </label>
            <input
              id={`${id}-date`}
              type="date"
              className={`${ui.fieldInput} font-sans`}
              value={form.purchaseDate}
              onChange={(e) => set("purchaseDate", e.target.value)}
              aria-invalid={err.purchaseDate ? true : undefined}
              aria-describedby={described("date", err.purchaseDate)}
            />
            {err.purchaseDate && (
              <p id={`${id}-date-error`} className={fieldError}>
                {err.purchaseDate}
              </p>
            )}
          </div>
        </div>
        <div className={ui.row2}>
          <div className={ui.field}>
            <label htmlFor={`${id}-receipt`} className={ui.fieldLabel}>
              No. Nota
            </label>
            <input
              id={`${id}-receipt`}
              className={`${ui.fieldInput} font-sans`}
              maxLength={100}
              value={form.receiptNo}
              onChange={(e) => set("receiptNo", e.target.value)}
              aria-invalid={err.receiptNo ? true : undefined}
              aria-describedby={described("receipt", err.receiptNo)}
            />
            {err.receiptNo && (
              <p id={`${id}-receipt-error`} className={fieldError}>
                {err.receiptNo}
              </p>
            )}
          </div>
          <div className={ui.field}>
            <label htmlFor={`${id}-shipping`} className={ui.fieldLabel}>
              Ongkir
            </label>
            <div className={ui.prefixWrap}>
              <span className={ui.prefixLabel}>Rp</span>
              <MoneyInput
                id={`${id}-shipping`}
                className={ui.prefixInput}
                placeholder="0"
                value={form.shippingCost}
                onValueChange={(v) => set("shippingCost", v)}
                aria-invalid={err.shippingCost ? true : undefined}
                aria-describedby={`${id}-shipping-hint ${described("shipping", err.shippingCost) ?? ""}`}
              />
            </div>
            <p id={`${id}-shipping-hint`} className="m-0 text-[12px] text-dark-500">
              Ongkir dibagi ke setiap baris sesuai nilai barangnya.
            </p>
            {err.shippingCost && (
              <p id={`${id}-shipping-error`} className={fieldError}>
                {err.shippingCost}
              </p>
            )}
          </div>
        </div>
        <div className={ui.field}>
          <label htmlFor={`${id}-notes`} className={ui.fieldLabel}>
            Catatan
          </label>
          <textarea
            id={`${id}-notes`}
            className={`${ui.fieldInput} min-h-20 font-sans`}
            maxLength={500}
            value={form.notes}
            onChange={(e) => set("notes", e.target.value)}
          />
        </div>
      </section>

      <section className="flex flex-col gap-3" aria-label="Barang">
        <h2 className={ui.sectionTitle}>Barang</h2>
        <div className={ui.tableWrap}>
          <table className="w-full min-w-[1060px] border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <th className={ui.thTight}>Produk</th>
                <th className={`${ui.thTight} w-[110px]`}>Satuan</th>
                <th className={`${ui.thTight} w-[90px]`}>Jumlah</th>
                <th className={`${ui.thTight} w-[130px]`}>Harga Satuan</th>
                <th className={`${ui.thTight} w-[210px]`}>Untuk</th>
                <th className={`${ui.thTight} w-[100px]`}>Bagian Ongkir</th>
                <th className={`${ui.thTight} w-[110px]`}>Harga Modal Per Satuan</th>
                <th className={`${ui.thTight} w-[70px]`}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {form.lines.map((line, i) => {
                const le = errors.lines[i] ?? {}
                const n = i + 1
                return (
                  <tr key={line.key} className={ui.tr}>
                    <td className={ui.tdTight}>
                      <ItemPicker
                        value={
                          line.itemId
                            ? { id: line.itemId, name: line.itemName, code: line.itemCode }
                            : null
                        }
                        onPick={(item) =>
                          setLine(
                            i,
                            {
                              itemId: item?.id ?? null,
                              itemName: item?.name ?? "",
                              itemCode: item?.code,
                              unitId: item?.defaultUnitId ?? line.unitId,
                              poItemId: null,
                              poLabel: undefined,
                            },
                            ["item", "unit", "target"],
                          )
                        }
                        inputId={`${id}-item-${n}`}
                        ariaLabel={`Produk baris ${n}`}
                        invalid={!!le.item}
                        className={pickerInput}
                      />
                    </td>
                    <td className={ui.tdTight}>
                      <UnitPicker
                        key={`${line.itemId}-${line.unitId}`}
                        unitId={line.unitId}
                        onPick={(u) =>
                          setLine(
                            i,
                            {
                              unitId: u?.id ?? null,
                              poItemId: null,
                              poLabel: undefined,
                            },
                            ["unit", "target"],
                          )
                        }
                        inputId={`${id}-unit-${n}`}
                        ariaLabel={`Satuan baris ${n}`}
                        className={pickerInput}
                      />
                    </td>
                    <td className={ui.tdTight}>
                      <input
                        aria-label={`Jumlah baris ${n}`}
                        className={cellInput}
                        inputMode="decimal"
                        value={qtyShown(line.qty)}
                        onChange={(e) => setLine(i, { qty: qtyTyped(e.target.value) }, ["qty"])}
                        aria-invalid={le.qty ? true : undefined}
                      />
                    </td>
                    <td className={ui.tdTight}>
                      <MoneyInput
                        aria-label={`Harga satuan baris ${n}`}
                        className={cellInput}
                        placeholder="0"
                        value={line.unitPrice}
                        onValueChange={(v) => setLine(i, { unitPrice: v }, ["unitPrice"])}
                        aria-invalid={le.unitPrice ? true : undefined}
                      />
                    </td>
                    <td className={ui.tdTight}>
                      <UntukSelect
                        line={line}
                        n={n}
                        invalid={!!le.target}
                        onPick={(poItemId, poLabel) =>
                          setLine(i, { poItemId, poLabel }, ["target"])
                        }
                      />
                    </td>
                    <td className={ui.tdTightCenter}>{formatRupiah(cost.lines[i].share)}</td>
                    <td className={`${ui.tdTightCenter} font-semibold`}>
                      {formatRupiah(cost.lines[i].landed)}
                    </td>
                    <td className={ui.tdTightCenter}>
                      <button
                        type="button"
                        className={`rounded-sm text-sm font-semibold text-error hover:underline ${ui.focusRing}`}
                        aria-label={`Hapus baris ${n}`}
                        onClick={() => removeLine(i)}
                      >
                        Hapus
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <LineErrors errors={errors} />
        {err.lines && <p className={fieldError}>{err.lines}</p>}
        <div>
          <button type="button" className={ui.btnOutline} onClick={addLine}>
            Tambah Baris
          </button>
        </div>
      </section>

      <section className={`${ui.panel} flex flex-col gap-2 sm:items-end`} aria-label="Total">
        <TotalRow label="Total Barang" value={cost.goods} />
        <TotalRow label="Ongkir" value={form.shippingCost || "0"} />
        <TotalRow label="Total" value={cost.total} strong />
      </section>

      <div className="flex flex-wrap items-center justify-end gap-4">
        {banner && (
          <span role="alert" className="flex-1 text-[12px] text-error">
            {banner}
          </span>
        )}
        <button
          type="button"
          className={ui.btnOutline}
          onClick={nav.back}
          disabled={save.isPending}
        >
          Batal
        </button>
        <button
          type="button"
          className={ui.btnOutline}
          onClick={() => void submit(false)}
          disabled={save.isPending}
        >
          Simpan sebagai Dipesan
        </button>
        <button
          type="button"
          className={ui.btnPrimary}
          onClick={() => void submit(true)}
          disabled={save.isPending}
        >
          {save.isPending ? "Menyimpan..." : "Simpan dan Terima Barang"}
        </button>
      </div>
    </div>
  )
}

// Same product and unit lines.
function UntukSelect({
  line,
  n,
  invalid,
  onPick,
}: {
  line: LineForm
  n: number
  invalid: boolean
  onPick: (poItemId: number | null, poLabel: string | undefined) => void
}) {
  const needs = useNeeds(
    line.itemId !== null && line.unitId !== null
      ? { itemId: line.itemId, unitId: line.unitId, linkable: 1, limit: 200 }
      : null,
  ).data
  const options = untukOptions(line, needs?.rows ?? [])
  return (
    <select
      aria-label={`Untuk baris ${n}`}
      className={cellInput}
      value={line.poItemId ?? ""}
      onChange={(e) => {
        const picked = options.find((o) => String(o.value) === e.target.value)
        onPick(picked?.value ?? null, picked?.label)
      }}
      aria-invalid={invalid ? true : undefined}
    >
      <option value="">Stok</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

// Line problems under the table.
function LineErrors({ errors }: { errors: PurchaseErrors }) {
  const rows = Object.entries(errors.lines)
    .map(([i, e]) => ({ n: Number(i) + 1, msgs: Object.values(e).filter(Boolean) }))
    .filter((r) => r.msgs.length > 0)
  if (rows.length === 0) return null
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {rows.map((r) => (
        <li key={r.n} className={fieldError}>
          Baris {r.n}: {r.msgs.join(" ")}
        </li>
      ))}
    </ul>
  )
}

function TotalRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={`flex w-full max-w-sm justify-between gap-6 text-sm ${strong ? "font-bold" : ""}`}
    >
      <span className="text-dark-500">{label}</span>
      <span className="text-dark-900">{formatRupiah(value)}</span>
    </div>
  )
}
