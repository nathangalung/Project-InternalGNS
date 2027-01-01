import { costWarning } from "@/features/items/ProductAdd/autofill"
import { resolveUnit, type UnitIndex, unitCode } from "@/features/units/match"
import type { LineRecommendation, MatchRowResult } from "@/types/api"
import { isLineComplete, type LineProblem } from "./lines"
import type { ProductItem } from "./wizard"

// Number or zero.
function amount(v: string | undefined): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

// Matched rows start from fn_recommend_lines.
export function importedLines(
  rows: MatchRowResult[],
  recs: LineRecommendation[],
  baseId: number,
  unitByText: UnitIndex = new Map(),
): ProductItem[] {
  const byItem = new Map(recs.map((r) => [r.itemId, r]))
  return rows.map((r, i) => {
    const m = r.matched
    const rec = m ? byItem.get(m.itemId) : undefined
    return {
      id: baseId + i + 1,
      itemId: m?.itemId,
      vendorId: rec?.vendorId,
      vendorProductId: rec?.vendorProductId,
      nama: m?.itemName ?? "",
      kodeImpa: m?.impaCode ?? "",
      requestedNama: r.requested.name,
      requestedKodeImpa: r.requested.impaCode.toUpperCase(),
      vendor: rec?.vendorName ?? "",
      jumlah: r.requested.qty,
      satuan: m?.defaultUnitCode ?? unitCode(unitByText, r.requested.unit),
      hargaBeli: Number(rec?.costPrice) > 0 ? Number(rec?.costPrice) : null,
      kind: rec?.kind,
      hargaJual: amount(rec?.sellingPrice),
      checked: false,
      newName: r.newName,
      // Stock hint, never sent
      inStock: rec?.stock?.length ? true : undefined,
    }
  })
}

// Adds unit and price doubts.
export function withDoubts(
  rows: MatchRowResult[],
  recs: LineRecommendation[],
  unitByText: UnitIndex,
): MatchRowResult[] {
  const byItem = new Map(recs.map((r) => [r.itemId, r]))
  return rows.map((r) => {
    if (!r.matched) return r
    const offered = r.matched.defaultUnitCode
    const asked = resolveUnit(unitByText, r.requested.unit)?.code
    const rec = byItem.get(r.matched.itemId)
    const doubts = [
      r.review,
      asked && offered && asked !== offered
        ? `Klien minta satuan ${asked}, produk ini ${offered}.`
        : undefined,
      costWarning(amount(rec?.costPrice), [amount(rec?.usualCost)], offered ?? ""),
    ].filter(Boolean)
    return doubts.length ? { ...r, review: doubts.join(" ") } : r
  })
}

// Every row lands in one group.
export function importSummary(
  lines: ProductItem[],
  rows: MatchRowResult[],
  unknownUnits: number,
  pricing = true,
  // Only PO import creates.
  autoCreate = false,
): string {
  const history = rows.filter((r) => r.matched && !r.review && r.source === "HISTORY").length
  const check = rows.filter((r) => r.matched && r.review).length
  const unknown = rows.filter((r) => !r.matched).length
  const createdRows = rows.filter((r) => r.matched && !r.review && r.source === "CREATED")
  const created = createdRows.length
  // Repeated requests share one product.
  const products = new Set(createdRows.map((r) => r.matched?.itemId)).size
  const asProducts = products < created ? ` sebagai ${products} produk baru` : ""
  const catalog = rows.length - history - check - unknown - created
  const pending = lines.filter((l) => !isLineComplete(l, pricing)).length
  const filled = lines.length - pending
  const fill = pending
    ? `${filled} terisi otomatis. ${pending} perlu dilengkapi sebelum dikirim.`
    : "Semua terisi otomatis."
  const units = unknownUnits
    ? ` ${unknownUnits} produk perlu satuan yang dikenal. Pilih satuannya lewat tombol Ubah.`
    : ""
  const head = `${lines.length} produk diimpor: ${history} dari quotation sebelumnya, ${catalog} cocok dengan katalog, `
  if (!autoCreate) {
    const missing = unknown
      ? " Produk yang belum ada di katalog tetap memakai nama dari berkas. Pilih atau buat produknya lewat tombol Ubah."
      : ""
    return (
      `${head}${check} perlu dicek, ${unknown} belum ada di katalog. ${fill}${units}${missing} ` +
      "Tandai setiap produk Sudah Dicek sebelum quotation dikirim."
    )
  }
  const added = created
    ? " Produk baru belum punya vendor dan harga. Lengkapi lewat tombol Ubah."
    : ""
  const missing = unknown
    ? ` Produk yang belum dikenali tetap memakai nama dari berkas. Pilih offer lewat tombol Ubah.`
    : ""
  return (
    `${head}${created} ditambahkan ke katalog${asProducts}, ${check} perlu dicek, ${unknown} belum dikenali. ` +
    `${fill}${units}${added}${missing}`
  )
}

// offset counts lines before the import.
export function importReview(
  lines: ProductItem[],
  rows: MatchRowResult[],
  offset: number,
): LineProblem[] {
  return rows.flatMap((r, i) =>
    r.matched && r.review
      ? [
          {
            id: lines[i].id,
            position: offset + i + 1,
            name: r.requested.name,
            problems: [`ditawarkan ${r.matched.itemName}. ${r.review}`],
          },
        ]
      : [],
  )
}
