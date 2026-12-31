import { useId, useRef, useState } from "react"
import LoadError from "@/components/shared/LoadError"
import LoadingState from "@/components/shared/LoadingState"
import MoneyInput from "@/components/shared/MoneyInput"
import NavTrail from "@/components/shared/NavTrail"
import NotFoundState from "@/components/shared/NotFoundState"
import RouteErrorFallback from "@/components/shared/RouteErrorFallback"
import UnsavedDialog from "@/components/shared/UnsavedDialog"
import { useNavTrail } from "@/hooks/useNavTrail"
import { useUnsavedGuard } from "@/hooks/useUnsavedGuard"
import { todayInJakarta } from "@/lib/date-range"
import { isMissing } from "@/lib/errors"
import { focusInvalid } from "@/lib/focus-invalid"
import { formatRupiah, toNum } from "@/lib/format"
import { listCrumb, pageCrumb } from "@/lib/nav-trail"
import { ui } from "@/lib/ui"
import { validateAsset } from "@/lib/upload-validation"
import type { PurchaseRow } from "@/types/api"
import { needs } from "./api"
import {
  emptyLine,
  formAgain,
  formFromNeeds,
  formFromPurchase,
  hasErrors,
  isOpenPurchase,
  type LineField,
  type LineForm,
  NOTA_FIRST,
  orderedElsewhere,
  PRICE_MISSING,
  type PurchaseErrors,
  type PurchaseForm as PurchaseFormState,
  preview,
  purchaseErrors,
  purchaseInput,
  qtyShown,
  qtyTyped,
  relinkItem,
  relinkUnit,
  serverErrors,
  untukOptions,
} from "./helpers"
import {
  useNeeds,
  useNeedsStart,
  usePurchaseMove,
  usePurchaseStart,
  useSavePurchase,
  useUploadReceipt,
} from "./hooks"
import { ItemPicker, UnitPicker, VendorPicker } from "./Pickers"
import { RECEIPT_ACCEPT } from "./ReceiptFile"

export type PurchaseFormProps = {
  // Absent when adding
  purchaseId?: number
  // Prefill from Tambah Pembelian
  needIds?: number[]
  // Prefill from a late or cancelled nota
  againId?: number
}

const listFallback = [listCrumb("/purchases/notas")]

// Loads the editor's start.
export default function PurchaseForm({ purchaseId, againId, needIds = [] }: PurchaseFormProps) {
  const stored = usePurchaseStart(purchaseId ?? againId)
  const ids = againId
    ? (stored.data?.lines ?? []).flatMap((l) => (l.poItemId ? [l.poItemId] : []))
    : needIds
  // Delivered POs still take purchases.
  const prefill = useNeedsStart(ids.length > 0 ? { ids, linkable: 1, limit: 200 } : null)

  if (purchaseId || againId) {
    if (!stored.data) {
      if (stored.isLoading) return <LoadingState label="Memuat pembelian…" />
      if (stored.error && !isMissing(stored.error)) {
        return <RouteErrorFallback error={stored.error} reset={() => void stored.refetch()} />
      }
      return <NotFoundState title="Pembelian Tidak Ditemukan" size="page" />
    }
    if (purchaseId) return <Editor stored={stored.data} initial={formFromPurchase(stored.data)} />
  }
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
  const today = todayInJakarta()
  const open = prefill.data?.rows ?? []
  const initial = stored.data ? formAgain(stored.data, open, today) : formFromNeeds(open, today)
  const nothing = ids.length > 0 && initial.lines.every((l) => l.itemId === null)
  return (
    <Editor
      again={stored.data && isOpenPurchase(stored.data.status) ? stored.data : undefined}
      initial={initial}
      notice={
        nothing
          ? "Tidak ada baris PO yang perlu dibeli. PO-nya sudah dibatalkan, atau barangnya sudah lengkap atau dipesan di nota lain."
          : undefined
      }
    />
  )
}

type EditorProps = {
  stored?: PurchaseRow
  // Open nota bought again on purpose
  again?: PurchaseRow
  initial: PurchaseFormState
  // Why nothing was prefilled
  notice?: string
}

const fieldError = "text-[12px] text-error"
const cellInput = `${ui.fieldInput} min-h-10 px-3 font-sans text-sm`
const caption = "mt-1 block text-[12px] text-dark-500 [overflow-wrap:anywhere]"
// Room for the clear button
const pickerInput = `${cellInput} pr-9!`

function Editor({ stored, again, initial, notice }: EditorProps) {
  const id = useId()
  const nextKey = useRef(0)
  const addRef = useRef<HTMLButtonElement>(null)
  const [start] = useState(initial)
  const [form, setForm] = useState(start)
  const [errors, setErrors] = useState<PurchaseErrors>({ fields: {}, lines: {} })
  const [banner, setBanner] = useState<string | null>(null)
  const save = useSavePurchase()
  const upload = useUploadReceipt()
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const move = usePurchaseMove()
  const busy = save.isPending || upload.isPending || move.isPending
  // Replacing a stored one is on the detail
  const hasNota = Boolean(stored?.receiptObjectKey)
  const { blocker, release } = useUnsavedGuard(form !== start || file !== null)
  const detail = stored && pageCrumb(`/purchases/${stored.id}`, `Pembelian ${stored.purchaseNo}`)
  const fallback = detail ? [...listFallback, detail] : listFallback
  const nav = useNavTrail(fallback)
  const cost = preview(form)

  if (stored && !isOpenPurchase(stored.status)) {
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

  function pickFile(picked: File | null) {
    setFile(picked)
    setFileError(null)
    if (!picked) return
    try {
      validateAsset("purchaseReceipt", picked)
    } catch (err) {
      setFileError((err as Error).message)
    }
  }

  function addLine() {
    nextKey.current += 1
    setForm((f) => ({ ...f, lines: [...f.lines, emptyLine(`baru-${nextKey.current}`)] }))
    setErrors((e) => ({ ...e, fields: { ...e.fields, lines: undefined } }))
  }

  function removeLine(i: number) {
    setForm((f) => ({ ...f, lines: f.lines.filter((_, j) => j !== i) }))
    setErrors({ fields: {}, lines: {} })
    // The pressed button is gone.
    addRef.current?.focus()
  }

  async function submit(receive: boolean) {
    const found = purchaseErrors(form)
    setErrors(found)
    setBanner(null)
    const noFile = receive && !file && !hasNota
    // Only receiving needs a file.
    const badFile = noFile ? NOTA_FIRST : file && fileError
    setFileError(badFile)
    if (hasErrors(found) || badFile) return focusInvalid()
    const input = purchaseInput(form)
    const ids = form.lines.flatMap((l) => (l.poItemId === null ? [] : [l.poItemId]))
    // Fresh, another buyer may have ordered.
    const now =
      ids.length > 0 ? await needs({ ids, linkable: 1, limit: 200 }).catch(() => null) : null
    const ask = orderedElsewhere(form, now?.rows ?? [], stored ?? again)
    // The second press confirms.
    if (ask && ask !== banner) return setBanner(ask)
    try {
      const saved = await save.mutateAsync(
        stored ? { id: stored.id, rowVersion: stored.rowVersion, input } : { input },
      )
      // Saved already, a failure only toasts.
      if (receive) await move.run(saved, "received", file ?? undefined, true)
      else if (file) await upload.mutateAsync({ id: saved.id, file }).catch(() => undefined)
      release()
      nav.leaveTo(pageCrumb(`/purchases/${saved.id}`, `Pembelian ${saved.purchaseNo}`))
    } catch (err) {
      const split = serverErrors(err)
      setErrors({ fields: split.fields, lines: split.lines })
      setBanner(split.banner)
      if (hasErrors(split)) focusInvalid()
    }
  }

  const title = stored ? `Ubah Pembelian ${stored.purchaseNo}` : "Nota Pembelian Baru"
  const err = errors.fields
  const described = (key: string, on: unknown) => (on ? `${id}-${key}-error` : undefined)

  return (
    <div className={ui.pageContent}>
      <NavTrail current={title} fallback={fallback} />
      <h1 className={ui.pageTitle}>{title}</h1>
      {notice && (
        <p role="note" className="m-0 rounded-md bg-[#FEF3C7] p-4 text-sm text-[#92400E]">
          {notice}
        </p>
      )}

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
              className={`${ui.fieldInput} pr-9! font-sans`}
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
            <label htmlFor={`${id}-expected`} className={ui.fieldLabel}>
              Perkiraan Tiba
            </label>
            <input
              id={`${id}-expected`}
              type="date"
              className={`${ui.fieldInput} font-sans`}
              value={form.expectedDate}
              onChange={(e) => set("expectedDate", e.target.value)}
              aria-invalid={err.expectedDate ? true : undefined}
              aria-describedby={`${id}-expected-hint ${described("expected", err.expectedDate) ?? ""}`}
            />
            <p id={`${id}-expected-hint`} className="m-0 text-[12px] text-dark-500">
              Lewat tanggal ini dan barang belum diterima, statusnya jadi Terlambat.
            </p>
            {err.expectedDate && (
              <p id={`${id}-expected-error`} className={fieldError}>
                {err.expectedDate}
              </p>
            )}
          </div>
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
        </div>
        <div className={ui.row2}>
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
          <div className={ui.field}>
            <label htmlFor={`${id}-ppn`} className={ui.fieldLabel}>
              PPN
            </label>
            <div className={ui.prefixWrap}>
              <span className={ui.prefixLabel}>Rp</span>
              <MoneyInput
                id={`${id}-ppn`}
                className={ui.prefixInput}
                placeholder="0"
                value={form.ppnAmount}
                onValueChange={(v) => set("ppnAmount", v)}
                aria-invalid={err.ppnAmount ? true : undefined}
                aria-describedby={`${id}-ppn-hint ${described("ppn", err.ppnAmount) ?? ""}`}
              />
            </div>
            <p id={`${id}-ppn-hint`} className="m-0 text-[12px] text-dark-500">
              Isi harga barang sebelum PPN. PPN tidak masuk harga modal.
            </p>
            {err.ppnAmount && (
              <p id={`${id}-ppn-error`} className={fieldError}>
                {err.ppnAmount}
              </p>
            )}
          </div>
          {!hasNota && (
            <div className={ui.field}>
              <label htmlFor={`${id}-file`} className={ui.fieldLabel}>
                Berkas Nota
              </label>
              <input
                id={`${id}-file`}
                type="file"
                accept={RECEIPT_ACCEPT}
                className={`${ui.fieldInput} font-sans`}
                onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
                aria-invalid={fileError ? true : undefined}
                aria-describedby={`${id}-file-hint ${described("file", fileError) ?? ""}`}
              />
              <p id={`${id}-file-hint`} className="m-0 text-[12px] text-dark-500">
                PDF atau foto (JPG, PNG), paling besar 20 MB. Wajib ada sebelum barang diterima.
              </p>
              {fileError && (
                <p id={`${id}-file-error`} className={fieldError}>
                  {fileError}
                </p>
              )}
            </div>
          )}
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
          <table className="w-full min-w-[1080px] border-collapse">
            <thead>
              <tr className={ui.theadRow}>
                <th className={ui.thTight}>Produk</th>
                <th className={`${ui.thTight} w-[110px]`}>Satuan</th>
                <th className={`${ui.thTight} w-[100px]`}>Jumlah</th>
                <th className={`${ui.thTight} w-[150px]`}>Harga Satuan</th>
                <th className={`${ui.thTight} w-[190px]`}>Untuk PO atau Stok</th>
                <th className={`${ui.thTight} w-[100px]`}>Bagian Ongkir</th>
                <th className={`${ui.thTight} w-[110px]`}>Harga Modal Per Satuan</th>
                <th className={`${ui.thTight} w-[70px]`}>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {form.lines.map((line, i) => {
                const le = errors.lines[i] ?? {}
                const n = i + 1
                const lineError = `${id}-line-${n}-error`
                const problem = (on: unknown) => (on ? lineError : undefined)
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
                          setLine(i, relinkItem(line, item), ["item", "unit", "target"])
                        }
                        inputId={`${id}-item-${n}`}
                        ariaLabel={`Produk baris ${n}`}
                        invalid={!!le.item}
                        describedBy={problem(le.item)}
                        className={pickerInput}
                      />
                      {/* The input clips long names */}
                      {line.itemId !== null && (
                        <span aria-hidden="true" className={caption}>
                          {line.itemCode ? `${line.itemCode} - ${line.itemName}` : line.itemName}
                        </span>
                      )}
                    </td>
                    <td className={ui.tdTight}>
                      <UnitPicker
                        unitId={line.unitId}
                        onPick={(u) =>
                          setLine(i, relinkUnit(line, u?.id ?? null), ["unit", "target"])
                        }
                        inputId={`${id}-unit-${n}`}
                        ariaLabel={`Satuan baris ${n}`}
                        invalid={!!le.unit}
                        describedBy={problem(le.unit)}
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
                        aria-describedby={problem(le.qty)}
                      />
                    </td>
                    <td className={ui.tdTight}>
                      <MoneyInput
                        aria-label={`Harga satuan baris ${n}`}
                        className={cellInput}
                        value={line.unitPrice}
                        onValueChange={(v) => setLine(i, { unitPrice: v }, ["unitPrice"])}
                        aria-invalid={le.unitPrice ? true : undefined}
                        aria-describedby={problem(le.unitPrice)}
                      />
                      {line.unitPrice === "" && line.priceHint && (
                        <span className={caption}>{line.priceHint}</span>
                      )}
                      {line.itemId !== null && toNum(line.unitPrice) === 0 && (
                        <span className={caption}>{PRICE_MISSING}</span>
                      )}
                    </td>
                    <td className={ui.tdTight}>
                      <UntukSelect
                        line={line}
                        n={n}
                        invalid={!!le.target}
                        describedBy={problem(le.target)}
                        onPick={(poItemId, poLabel) =>
                          setLine(i, { poItemId, poLabel, link: undefined }, ["target"])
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
        <LineErrors errors={errors} idFor={(n) => `${id}-line-${n}-error`} />
        {err.lines && <p className={fieldError}>{err.lines}</p>}
        <div>
          <button ref={addRef} type="button" className={ui.btnOutline} onClick={addLine}>
            Tambah Baris
          </button>
        </div>
      </section>

      <section className={`${ui.panel} flex flex-col gap-2 sm:items-end`} aria-label="Total">
        <TotalRow label="Total Barang" value={cost.goods} />
        <TotalRow label="Ongkir" value={form.shippingCost || "0"} />
        {Number(form.ppnAmount) > 0 && <TotalRow label="PPN" value={form.ppnAmount} />}
        <TotalRow label="Total" value={cost.total} strong />
      </section>

      <div className="flex flex-wrap items-center justify-end gap-4">
        {banner && (
          <span role="alert" className="flex-1 text-[12px] text-error">
            {banner}
          </span>
        )}
        <button type="button" className={ui.btnOutline} onClick={nav.back} disabled={busy}>
          Batal
        </button>
        <button
          type="button"
          className={ui.btnOutline}
          onClick={() => void submit(false)}
          disabled={busy}
        >
          {stored ? "Simpan" : "Simpan sebagai Dipesan"}
        </button>
        <button
          type="button"
          className={ui.btnPrimary}
          onClick={() => void submit(true)}
          disabled={busy}
        >
          {busy ? "Menyimpan..." : "Simpan dan Terima Barang"}
        </button>
      </div>
      <UnsavedDialog blocker={blocker} />
    </div>
  )
}

// Same product and unit lines.
function UntukSelect({
  line,
  n,
  invalid,
  describedBy,
  onPick,
}: {
  line: LineForm
  n: number
  invalid: boolean
  describedBy?: string
  onPick: (poItemId: number | null, poLabel: string | undefined) => void
}) {
  const rows = useNeeds(
    line.itemId !== null && line.unitId !== null
      ? { itemId: line.itemId, unitId: line.unitId, linkable: 1, limit: 200 }
      : null,
  ).data?.rows
  const options = untukOptions(line, rows ?? [])
  const chosen = options.find((o) => o.value === line.poItemId)?.label
  return (
    <>
      <select
        aria-label={`Untuk baris ${n}`}
        className={cellInput}
        value={line.poItemId ?? ""}
        onChange={(e) => {
          const picked = options.find((o) => String(o.value) === e.target.value)
          onPick(picked?.value ?? null, picked?.label)
        }}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
      >
        <option value="">Stok</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {/* The select clips long names */}
      {chosen && (
        <span aria-hidden="true" className={caption}>
          {chosen}
        </span>
      )}
      {line.link?.poLabel && line.itemId !== null && line.unitId !== null && (
        <span role="status" className={caption}>
          Tidak lagi untuk {line.link.poLabel}, karena produk atau satuannya berbeda.
        </span>
      )}
    </>
  )
}

// Line problems under the table.
function LineErrors({ errors, idFor }: { errors: PurchaseErrors; idFor: (n: number) => string }) {
  const rows = Object.entries(errors.lines)
    .map(([i, e]) => ({ n: Number(i) + 1, msgs: Object.values(e).filter(Boolean) }))
    .filter((r) => r.msgs.length > 0)
  if (rows.length === 0) return null
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {rows.map((r) => (
        <li key={r.n} id={idFor(r.n)} className={fieldError}>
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
