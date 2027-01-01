import { describe, expect, it } from "vitest"
import { filled, need } from "@/test/purchase-form"
import type { PurchaseNeedRow, PurchaseRow } from "@/types/api"
import { emptyLine } from "./purchaseInput"
import {
  groupNeeds,
  isReadyGroup,
  needLabel,
  needsChanged,
  orderedElsewhere,
  poLabel,
  targetOptions,
} from "./purchaseNeeds"

describe("PO targets", () => {
  it("labels a PO and its need", () => {
    expect(poLabel(undefined)).toBe("Belum ada No. PO")
    expect(poLabel("A")).toBe("PO A")
    expect(poLabel("PO/SCN/0092")).toBe("PO/SCN/0092")
    expect(poLabel("po 12")).toBe("po 12")
    expect(poLabel("PORT-1")).toBe("PO PORT-1")
    expect(needLabel(need)).toBe("PO-KLIEN-1 No. 1, PT Samudra, sisa 40 PCS, dipesan 10 PCS")
  })

  it("offers needs of the same product and unit, the kept link first", () => {
    const line = { ...filled().lines[0], poItemId: 77, poLabel: "PO Lama, PT Lama" }
    const other = { ...need, poItemId: 33, unitId: 3 }
    expect(targetOptions(line, [need, other, { ...need, poItemId: 77 }])).toEqual([
      { value: 77, label: "PO Lama, PT Lama" },
      { value: 31, label: "PO-KLIEN-1 No. 1, PT Samudra, sisa 40 PCS, dipesan 10 PCS" },
    ])
    expect(targetOptions(emptyLine("x"), [need])).toEqual([])
    expect(targetOptions({ ...line, poLabel: undefined }, [need])).toEqual([
      { value: 31, label: "PO-KLIEN-1 No. 1, PT Samudra, sisa 40 PCS, dipesan 10 PCS" },
    ])
  })
})

describe("purchase line target lookup", () => {
  it("labels a need without an order", () => {
    expect(needLabel({ ...need, orderedQty: "0.000" })).toBe(
      "PO-KLIEN-1 No. 1, PT Samudra, sisa 40 PCS",
    )
  })

  it("keeps a need whose PO name differs", () => {
    const renamed = { ...filled().lines[0], itemName: "Tali Tambat Nylon 20mm" }
    const ordered = { ...need, itemName: "Tali Tambat 20mm" }
    expect(targetOptions(renamed, [ordered])).toEqual([
      { value: need.poItemId, label: needLabel(ordered) },
    ])
  })
})

describe("needs per vendor", () => {
  const unknown = { ...need, poItemId: 50, vendorId: undefined, vendorName: undefined }
  const other = { ...need, poItemId: 51, vendorId: 8, vendorName: "Toko Tali" }

  it("makes a group each, unknown last", () => {
    const groups = groupNeeds([unknown, need, other, { ...need, poItemId: 52 }])
    expect(groups.map((g) => [g.vendorName, g.rows.map((n) => n.poItemId)])).toEqual([
      ["Toko Baut", [31, 52]],
      ["Toko Tali", [51]],
      ["", [50]],
    ])
  })

  it("is ready with a vendor and every price", () => {
    const of = (...rows: PurchaseNeedRow[]) => isReadyGroup(groupNeeds(rows)[0])
    expect(of(need)).toBe(true)
    expect(of(need, { ...need, unitCost: undefined })).toBe(false)
    expect(of(unknown)).toBe(false)
    expect(isReadyGroup({ vendorId: 4, vendorName: "Toko Baut", rows: [] })).toBe(false)
  })
})

describe("orderedElsewhere", () => {
  const form = (qty: string) => filled({ lines: [{ ...emptyLine("a"), poItemId: 31, qty }] })

  it("names a line another purchase already ordered", () => {
    expect(orderedElsewhere(form("41"), [need])).toBe(
      "Sudah dipesan di nota lain: Tali Tambat (10 PCS). Simpan sekali lagi kalau memang mau membeli lebih.",
    )
    expect(orderedElsewhere(form("40"), [need])).toBeNull()
    expect(orderedElsewhere(form("60"), [{ ...need, orderedQty: "0" }])).toBeNull()
  })

  it("leaves out what this purchase ordered itself", () => {
    const stored = { lines: [{ poItemId: 31, poQty: "10.000" }] } as PurchaseRow
    expect(orderedElsewhere(form("60"), [need], stored)).toBeNull()
  })
})

describe("needsChanged", () => {
  const shown = { ...need, needQty: "40.000" }

  it("names lines ordered, received or cut since shown", () => {
    const text =
      "Kebutuhan barang ini baru berubah: Tali Tambat. Tekan Buat Nota sekali lagi kalau tetap mau membeli."
    expect(needsChanged([shown], [{ ...shown, needQty: "30.000" }])).toBe(text)
    // Bought in full, no longer listed.
    expect(needsChanged([shown], [])).toBe(text)
  })

  it("stays quiet while the need holds", () => {
    expect(needsChanged([shown], [shown])).toBeNull()
    expect(needsChanged([shown], [{ ...shown, needQty: "50" }])).toBeNull()
  })
})
