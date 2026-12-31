import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api-client"
import { isVersionConflict } from "@/lib/errors"
import { problem } from "@/test/problem"
import type {
  PoCompletenessIssue,
  PoIncompleteProblem,
  PoLineCoverage,
  PurchaseOrderRow,
} from "@/types/api"
import {
  cancelLines,
  cancelReturns,
  canDownloadDeliveryNote,
  completenessIssues,
  deliveredEffect,
  deliveryNoteFileName,
  isInvoiceFiled,
  isPoFileLocked,
  isPoLockRefusal,
  nextGatedMove,
  PO_CONFLICT_MESSAGE,
  PO_LABEL,
  PO_LOCKED_CODE,
  PO_NUMBER_MISSING,
  PO_NUMBER_REQUIRED_MESSAGE,
  PO_STATUS_CONFIG,
  PO_STATUS_ORDER,
  poBreakdown,
  poClientEditable,
  poDetailsErrors,
  poEditLockReason,
  poErrorMessage,
  poNumberRequired,
  poRef,
  returnErrors,
  uploadRules,
} from "./helpers"

// WCAG relative luminance of #RRGGBB.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe("PO status maps", () => {
  it.each(Object.entries(PO_STATUS_CONFIG))("%s badge text is at least 4.5:1", (_, c) => {
    expect(contrast(c.color, c.bg)).toBeGreaterThanOrEqual(4.5)
  })

  it("labels every status in server order", () => {
    expect(PO_STATUS_ORDER).toEqual([
      "PENDING",
      "UPLOADED",
      "ON_PROGRESS",
      "DELIVERED",
      "CANCELLED",
    ])
    expect(PO_LABEL.CANCELLED).toBe("Dibatalkan")
  })
})

describe("isPoFileLocked", () => {
  it.each([
    ["PENDING", false],
    ["UPLOADED", false],
    ["ON_PROGRESS", false],
    ["DELIVERED", true],
    ["CANCELLED", true],
  ] as const)("%s -> %s", (status, locked) => {
    expect(isPoFileLocked(status)).toBe(locked)
  })
})

describe("poClientEditable", () => {
  // Reopened delivered PO reopens client too.
  it.each([
    ["PENDING", false, true],
    ["UPLOADED", false, true],
    ["ON_PROGRESS", false, true],
    ["DELIVERED", true, false],
    ["DELIVERED", false, true],
    ["CANCELLED", true, false],
  ] as const)("%s, lines locked %s -> %s", (status, linesLocked, editable) => {
    expect(poClientEditable({ status, linesLocked })).toBe(editable)
  })
})

describe("poEditLockReason", () => {
  it.each([
    ["PENDING", false, null],
    ["ON_PROGRESS", false, null],
    ["DELIVERED", false, null],
    [
      "DELIVERED",
      true,
      "PO yang sudah dikirim hanya bisa diubah jika invoicenya dibatalkan dan invoice pengganti belum diterbitkan.",
    ],
    ["CANCELLED", true, "PO yang dibatalkan tidak dapat diubah."],
    ["UPLOADED", true, "PO ini tidak dapat diubah."],
  ] as const)("%s, locked %s", (status, linesLocked, reason) => {
    expect(poEditLockReason({ status, linesLocked })).toBe(reason)
  })
})

describe("canDownloadDeliveryNote", () => {
  // The first download issues the number.
  it.each([
    ["ON_PROGRESS", true],
    ["DELIVERED", true],
    ["PENDING", false],
    ["UPLOADED", false],
    ["CANCELLED", false],
  ] as const)("%s -> %s", (status, ok) => {
    expect(canDownloadDeliveryNote({ status })).toBe(ok)
  })
})

describe("deliveryNoteFileName", () => {
  it("uses the stored number, safe for a filename", () => {
    expect(deliveryNoteFileName("DN-2600121/GNS/IX/2026")).toBe("DN-2600121_GNS_IX_2026.pdf")
  })
})

describe("isInvoiceFiled", () => {
  it.each([
    [undefined, false],
    ["draft", false],
    ["cancelled", false],
    ["sent", true],
    ["paid", true],
    ["overdue", true],
  ] as const)("%s -> %s", (status, filed) => {
    expect(isInvoiceFiled(status)).toBe(filed)
  })
})

describe("poErrorMessage", () => {
  it("translates the optimistic-lock 409", () => {
    const err = new ApiError(
      409,
      problem(409, {
        code: "version_conflict",
        detail: "Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.",
      }),
      "Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.",
    )
    expect(poErrorMessage(err, "x")).toBe(PO_CONFLICT_MESSAGE)
  })

  it("keeps the lock 409 prose", () => {
    const msg = "Nomor dan tanggal PO tidak dapat diubah setelah invoice dikirim."
    const body = problem(409, { detail: msg, code: "po_locked" })
    expect(poErrorMessage(new ApiError(409, body, msg), "x")).toBe(msg)
  })

  it("falls back for an empty message", () => {
    expect(poErrorMessage(new ApiError(500, null, ""), "Gagal.")).toBe("Gagal.")
  })
})

describe("409 classification", () => {
  const lockBody = problem(409, { detail: "Berkas PO tidak dapat diubah.", code: "po_locked" })
  const versionBody = problem(409, {
    detail: "Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.",
    code: "version_conflict",
  })
  it.each([
    ["lock with code", new ApiError(409, lockBody, "Berkas PO tidak dapat diubah."), true, false],
    ["stale version", new ApiError(409, versionBody, "x"), false, true],
    [
      "untagged 409 naming row_version",
      new ApiError(409, null, "row_version mismatch"),
      false,
      false,
    ],
    ["409 without code or version", new ApiError(409, null, "Konflik."), false, false],
    ["other code", new ApiError(409, problem(409, { code: "other" }), "Konflik."), false, false],
    ["422 with the lock code", new ApiError(422, lockBody, "x"), false, false],
    ["plain Error", new Error("row_version"), false, false],
  ] as const)("%s", (_, err, lock, version) => {
    expect(isPoLockRefusal(err)).toBe(lock)
    expect(isVersionConflict(err)).toBe(version)
  })

  it("names the server code", () => {
    expect(PO_LOCKED_CODE).toBe("po_locked")
  })
})

describe("uploadRules", () => {
  it.each([
    // status, hasFile, detailsLocked -> fileLocked, needsFile, editable
    ["PENDING", false, false, false, true, true],
    ["PENDING", true, false, false, false, true],
    ["UPLOADED", true, false, false, false, true],
    ["ON_PROGRESS", false, false, false, true, true],
    // No file at work: details stay fixable
    ["DELIVERED", false, false, true, false, true],
    ["DELIVERED", true, false, true, false, true],
    ["DELIVERED", true, true, true, false, false],
    ["CANCELLED", false, false, true, false, true],
    ["CANCELLED", true, true, true, false, false],
    // An open file keeps the modal useful
    ["UPLOADED", true, true, false, false, true],
  ] as const)(
    "%s file=%s locked=%s",
    (status, hasFile, locked, fileLocked, needsFile, editable) => {
      expect(uploadRules(status, hasFile, locked)).toEqual({ fileLocked, needsFile, editable })
    },
  )
})

describe("poBreakdown", () => {
  const po = {
    discountPct: "10.00",
    poTotalProduk: "1000000.00",
    poTotalDiscount: "100000.00",
    poSubtotal: "950000.00",
    poDppNilaiLain: "870833.33",
    poPpnAmount: "104500.00",
    poGrandTotal: "1054500.00",
    poTotalProfit: "200000.00",
  } as PurchaseOrderRow

  // 1.000.000 products less 100.000, plus 50.000 shipping.
  it("reads every figure from the PO, not the quotation", () => {
    expect(poBreakdown(po)).toEqual({
      total: 1050000,
      discounts: [{ label: "Diskon Produk 10%", amount: 100000 }],
      subTotal: 950000,
      dppNilaiLain: 870833.33,
      ppn12: 104500,
      totalProfit: 200000,
      grandTotal: 1054500,
    })
  })
})

describe("nextGatedMove", () => {
  const work = { to: "ON_PROGRESS", label: "Dalam Progres", requiresNote: false } as const
  const deliver = { to: "DELIVERED", label: "Dikirim", requiresNote: false } as const
  const cancel = { to: "CANCELLED", label: "Dibatalkan", requiresNote: true } as const

  it.each([
    ["uploaded starts work", "UPLOADED", [cancel, work], work],
    ["work delivers", "ON_PROGRESS", [work, deliver, cancel], deliver],
    ["no gated move offered", "ON_PROGRESS", [cancel], undefined],
    ["pending has none", "PENDING", [cancel], undefined],
    ["delivered has none", "DELIVERED", [], undefined],
  ] as const)("%s", (_name, status, transitions, want) => {
    expect(nextGatedMove(status, [...transitions])).toEqual(want)
  })

  it("reads missing transitions as none", () => {
    expect(nextGatedMove("UPLOADED", undefined)).toBeUndefined()
  })
})

describe("completenessIssues", () => {
  const issues: PoCompletenessIssue[] = [
    {
      kind: "client",
      id: 4,
      name: "PT Samudra, Tbk",
      message: "Data klien PT Samudra, Tbk belum lengkap: Narahubung aktif",
      missing: [{ code: "contact_inactive", label: "Narahubung aktif" }],
    },
    {
      kind: "vendor",
      id: 3,
      name: "CV Bahari",
      message: "Data vendor CV Bahari belum lengkap: Telepon, Email, Link Toko atau Alamat",
      missing: [{ code: "vendor_reach", label: "Telepon, Email, Link Toko atau Alamat" }],
    },
    {
      kind: "shipping",
      id: 57,
      message: "Alamat pengiriman belum diisi",
      missing: [{ code: "shipping_address", label: "Alamat Pengiriman" }],
    },
  ]
  const gate = problem(422, { code: "po_incomplete", detail: "…" })
  const body: PoIncompleteProblem = { ...gate, issues }

  it("reads the gate's typed issues in server order", () => {
    const err = new ApiError(422, body, "…")
    expect(completenessIssues(err)).toEqual(issues)
  })

  it.each<[string, unknown]>([
    ["another 422", new ApiError(422, problem(422, { fields: { status: "x" } }), "x")],
    ["the code without issues", new ApiError(422, gate, "…")],
    ["the gate code on another status", new ApiError(409, body, "…")],
    ["no body", new ApiError(422, null, "x")],
    ["an empty issue list", new ApiError(422, { ...body, issues: [] } as PoIncompleteProblem, "…")],
    ["a plain Error", new Error("x")],
  ])("ignores %s", (_name, err) => {
    expect(completenessIssues(err)).toBeNull()
  })
})

describe("deliveredEffect", () => {
  const made = "Invoice langsung dibuat dari data PO ini."

  it("says when the shipping stays off the invoice", () => {
    expect(deliveredEffect([{ hargaSatuan: 5000 }], 150_000)).toBe(
      `${made} Biaya pengiriman Rp150.000 tidak ikut ditagih di invoice itu.`,
    )
    expect(deliveredEffect([{ hargaSatuan: 5000 }], 0)).toBe(made)
    // Shipping alone is billed.
    expect(deliveredEffect([], 150_000)).toBe(made)
  })
})

describe("PO number", () => {
  it("names a PO by its number, else by its quotation", () => {
    expect(poRef({ poNumber: "PO/KLIEN/7", quotationNo: "Q-00011/GNS/X/2026" })).toBe("PO/KLIEN/7")
    expect(poRef({ quotationNo: "Q-00011/GNS/X/2026" })).toBe("PO dari Q-00011/GNS/X/2026")
    expect(PO_NUMBER_MISSING).toBe("Belum ada No. PO")
  })

  // Mirrors fn_update_po_details.
  it.each<[PurchaseOrderRow["status"], boolean]>([
    ["PENDING", false],
    ["UPLOADED", false],
    ["ON_PROGRESS", true],
    ["DELIVERED", true],
    ["CANCELLED", false],
  ])("%s requires the number: %s", (status, want) => {
    expect(poNumberRequired(status)).toBe(want)
  })

  it("puts a details refusal on its fields", () => {
    const err = new ApiError(
      422,
      problem(422, {
        fields: {
          poNumber: PO_NUMBER_REQUIRED_MESSAGE,
          poDate: "Tanggal PO tidak valid. Pilih tanggal dari kalender.",
          other: "x",
        },
      }),
      "Unprocessable",
    )
    expect(poDetailsErrors(err)).toEqual({
      fields: {
        poNumber: PO_NUMBER_REQUIRED_MESSAGE,
        poDate: "Tanggal PO tidak valid. Pilih tanggal dari kalender.",
      },
      banner: "x",
    })
  })

  it.each<[string, unknown]>([
    ["a conflict", new ApiError(409, problem(409), "Conflict")],
    ["a plain error", new Error("boom")],
  ])("leaves %s to the toast", (_name, err) => {
    expect(poDetailsErrors(err)).toBeNull()
  })
})

describe("poBreakdown steps", () => {
  it("shows one row per filed step", () => {
    const po = {
      discountPct: "0.00",
      discountSteps: [
        { kind: "pct", value: "5.00", amount: "50000.00" },
        { kind: "nominal", value: "10000.00", amount: "10000.00" },
      ],
      poTotalDiscount: "60000.00",
      poSubtotal: "940000.00",
    } as PurchaseOrderRow
    expect(poBreakdown(po).discounts).toEqual([
      { label: "Diskon Produk 5%", amount: 50000 },
      { label: "Diskon Produk", amount: 10000 },
    ])
  })
})

describe("goods of a cancelled delivered PO", () => {
  const source = {
    kind: "purchase",
    purchaseLineId: 1,
    purchaseNo: "PB-1",
    purchaseStatus: "received",
    vendorName: "Toko",
    qty: "3.00",
    cost: "3001.50",
  }
  const line = (kind: string, sources: object[]) =>
    ({ itemName: "Baut", unitCode: "PCS", kind, sources }) as PoLineCoverage
  const lines = cancelLines([
    line("goods", [
      source,
      { ...source, purchaseStatus: "ordered" },
      { kind: "stock", qty: "2", cost: "10" },
    ]),
    line("service", [source]),
  ])

  it("asks only about goods received for this PO", () => {
    expect(lines).toEqual([
      {
        id: 1,
        name: "Baut",
        qty: "3 PCS",
        purchaseNo: "PB-1",
        vendorName: "Toko",
        back: false,
        refund: "3001.50",
      },
    ])
  })

  it("sends only the lines going back", () => {
    expect(cancelReturns(lines)).toEqual([])
    expect(cancelReturns([{ ...lines[0], back: true, refund: "" }])).toEqual([
      { purchaseLineId: 1, refundAmount: "0" },
    ])
  })

  it("puts a refusal on its own line", () => {
    const err = new ApiError(
      422,
      problem(422, {
        fields: {
          "returns[0].purchaseLineId": "Belum diterima.",
          "returns[1].refundAmount": "Terlalu besar.",
          reason: "Isi alasan.",
          status: "Bukan Dikirim.",
        },
      }),
      "x",
    )
    const returns = [
      { purchaseLineId: 11, refundAmount: "1" },
      { purchaseLineId: 12, refundAmount: "1" },
    ]
    expect(returnErrors(err, returns)).toEqual({
      reason: "Isi alasan.",
      documentKey: undefined,
      refundNote: undefined,
      lines: { 11: "Belum diterima.", 12: "Terlalu besar." },
      banner: "Bukan Dikirim.",
    })
  })
})
