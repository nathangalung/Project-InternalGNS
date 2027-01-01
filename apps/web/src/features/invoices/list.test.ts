import { describe, expect, it } from "vitest"
import type { InvoiceBackendRow } from "@/types/api"
import type { InvoiceFilterValues } from "./InvoiceFilter"
import {
  canExportCoretax,
  detailSearch,
  invoiceListParams,
  reexportBulkText,
  reexportInvoiceText,
  rowFromBackend,
} from "./list"

function invoice(over: Partial<InvoiceBackendRow> = {}): InvoiceBackendRow {
  const status = over.status ?? "sent"
  return {
    id: 3,
    invoiceNo: "INV-3",
    quotationId: 103,
    quotationNo: "Q-3",
    companyClientId: 9,
    companyName: "PT Laut",
    invoiceDate: "2026-09-01",
    dueDate: "2026-10-01",
    total: "2000000",
    status,
    effectiveStatus: status,
    rowVersion: 1,
    ppnEnabled: true,
    createdAt: "2026-09-01T03:00:00Z",
    ...over,
  } as InvoiceBackendRow
}

const noFilter: InvoiceFilterValues = {
  createdPreset: "all",
  createdStart: "",
  createdEnd: "",
  duePreset: "all",
  dueStart: "",
  dueEnd: "",
  statuses: [],
  minTotal: "",
  maxTotal: "",
  awaiting: false,
}

describe("invoiceListParams", () => {
  it("leaves cancelled out by default", () => {
    expect(invoiceListParams("", null, 10, 20)).toEqual({
      q: undefined,
      limit: 10,
      offset: 20,
      sortBy: "createdAt",
      sortDir: "desc",
      effectiveStatus: "draft,sent,paid,overdue",
    })
    expect(invoiceListParams("", noFilter, 10, 0).effectiveStatus).toBe("draft,sent,paid,overdue")
  })

  it("lists cancelled only when the cancelled status is picked", () => {
    const f = { ...noFilter, statuses: ["CANCELLED", "OVERDUE"] as const }
    expect(invoiceListParams("INV", { ...f, statuses: [...f.statuses] }, 10, 0)).toMatchObject({
      q: "INV",
      effectiveStatus: "cancelled,overdue",
    })
  })

  it("sends the date windows and the total band", () => {
    const p = invoiceListParams(
      "",
      {
        ...noFilter,
        createdPreset: "custom",
        createdStart: "2026-09-01",
        createdEnd: "2026-09-30",
        duePreset: "custom",
        dueStart: "2026-10-01",
        dueEnd: "2026-10-31",
        minTotal: "Rp 1.000",
        maxTotal: "0",
      },
      10,
      0,
    )
    expect(p).toMatchObject({
      dateFrom: "2026-09-01",
      dateTo: "2026-09-30",
      dueFrom: "2026-10-01",
      dueTo: "2026-10-31",
      minTotal: "1000",
    })
    expect(p.maxTotal).toBeUndefined()
  })

  it("lists the awaiting replacement queue as cancelled only", () => {
    const f = { ...noFilter, statuses: ["PAID" as const], awaiting: true }
    expect(invoiceListParams("", f, 10, 0)).toMatchObject({
      awaitingReplacement: "true",
      effectiveStatus: "cancelled",
    })
    expect(invoiceListParams("", noFilter, 10, 0).awaitingReplacement).toBeUndefined()
  })

  it("sends a maximum total", () => {
    expect(invoiceListParams("", { ...noFilter, maxTotal: "5.000" }, 10, 0).maxTotal).toBe("5000")
  })
})

describe("rowFromBackend", () => {
  it("maps the display fields", () => {
    expect(rowFromBackend(invoice())).toEqual({
      id: 3,
      quotationId: 103,
      companyClientId: 9,
      invoiceNo: "INV-3",
      client: "PT Laut",
      createdAt: "2026-09-01",
      dueDate: "2026-10-01",
      total: "Rp2.000.000",
      totalNumber: 2000000,
      status: "SENT",
      ppnEnabled: true,
    })
  })

  it.each<[string, Partial<InvoiceBackendRow>, string]>([
    ["a cancelled invoice reads as cancelled", { status: "cancelled" }, "CANCELLED"],
    [
      "a sent invoice past due reads as overdue",
      { status: "sent", effectiveStatus: "overdue" },
      "OVERDUE",
    ],
  ])("%s", (_name, over, want) => {
    expect(rowFromBackend(invoice(over)).status).toBe(want)
  })

  it("falls back to the subtotal and 0, never to a due date", () => {
    const row = rowFromBackend(
      invoice({
        total: undefined,
        subtotal: "abc",
        dueDate: undefined,
      } as Partial<InvoiceBackendRow>),
    )
    expect(row).toMatchObject({ totalNumber: 0, dueDate: undefined })
    const blank = rowFromBackend(
      invoice({ total: undefined, subtotal: undefined } as Partial<InvoiceBackendRow>),
    )
    expect(blank.totalNumber).toBe(0)
  })
})

describe("detailSearch", () => {
  // Quotation route opens newest.
  it("names a cancelled invoice, which a replacement may follow", () => {
    expect(detailSearch(rowFromBackend(invoice({ status: "cancelled" })))).toEqual({ invoiceId: 3 })
    expect(detailSearch(rowFromBackend(invoice()))).toEqual({})
  })
})

describe("canExportCoretax", () => {
  // Coretax refuses cancelled invoices.
  it("offers no XML for an invoice without PPN", () => {
    expect(canExportCoretax(rowFromBackend(invoice({ ppnEnabled: false })))).toBe(false)
  })

  it("offers the XML for every row but a cancelled invoice", () => {
    expect(canExportCoretax(rowFromBackend(invoice({ status: "cancelled" })))).toBe(false)
    for (const status of ["draft", "sent", "paid", "overdue"] as const) {
      expect(canExportCoretax(rowFromBackend(invoice({ status })))).toBe(true)
    }
  })
})

describe("Coretax re-export copy", () => {
  it("names the invoice and its export day", () => {
    const row = rowFromBackend(invoice({ coretaxExportedAt: "2026-11-02T03:00:00Z" }))
    expect(row.coretaxExportedAt).toBe("2026-11-02T03:00:00Z")
    expect(reexportInvoiceText(row.invoiceNo, "2026-11-02T03:00:00Z")).toBe(
      "Invoice INV-3 sudah diekspor ke Coretax pada 02 Nov 2026. Mengunggahnya lagi ke Coretax dapat membuat faktur ganda. Lanjutkan unduh?",
    )
  })

  it("counts the workbook's exported invoices", () => {
    expect(reexportBulkText(2)).toBe(
      "Ekspor ini memuat 2 invoice yang sudah pernah diekspor ke Coretax. Mengunggahnya lagi ke Coretax dapat membuat faktur ganda. Lanjutkan ekspor?",
    )
  })
})
