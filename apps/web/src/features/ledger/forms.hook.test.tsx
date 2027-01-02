import { QueryClientProvider } from "@tanstack/react-query"
import { act, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import CashEntryModal from "@/features/cashEntries/CashEntryModal"
import { ApiError } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"
import { button, click, mount, rerender, settle, type, unmount } from "@/test/dom"
import { problem } from "@/test/problem"
import { testQueryClient } from "@/test/query"
import type { BankAccountRow, PayableRow } from "@/types/api"
import Accounts from "./Accounts"
import * as ledgerApi from "./api"
import type { Bill } from "./bills"
import { OpeningInvoiceModal } from "./OpeningInvoiceModal"
import PaymentModal from "./PaymentModal"
import ReturnNoteModal from "./ReturnNoteModal"
import TaxModal from "./TaxModal"

vi.mock("./api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./api")>()),
  accounts: vi.fn(async () => []),
  updateAccount: vi.fn(),
  payInvoice: vi.fn(),
  payPurchase: vi.fn(),
  setPurchaseTax: vi.fn(),
  purchaseReturns: vi.fn(),
  setReturnNote: vi.fn(),
}))

const nothing = () => {}
const bill: Bill = {
  side: "receivables",
  id: 4,
  no: "INV-1",
  party: "PT Uji",
  due: "1000000",
  rowVersion: 1,
  since: "2026-01-01",
}
const purchase = {
  purchaseId: 2,
  purchaseNo: "PB-1",
  vendorName: "Toko",
  rowVersion: 1,
} as PayableRow

let qc = testQueryClient()
const page = (node: ReactNode) => <QueryClientProvider client={qc}>{node}</QueryClientProvider>

async function open(node: ReactNode) {
  qc = testQueryClient()
  qc.setQueryData(queryKeys.auth.me(), { id: 1, role: "finance" })
  qc.setQueryData(queryKeys.cashEntries.all, [])
  await mount(page(node))
  await settle()
}

const labelled = (label: string) => {
  const el = [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))
  return document.getElementById(el?.htmlFor ?? "") as HTMLInputElement
}
const focused = () => document.activeElement?.getAttribute("aria-invalid")

beforeEach(() => vi.clearAllMocks())
afterEach(unmount)

describe("a refused save", () => {
  it.each<[string, ReactNode, string]>([
    ["a payment", <PaymentModal key="p" bill={bill} onClose={nothing} />, "Uang yang Diterima"],
    ["a cash entry", <CashEntryModal key="c" onClose={nothing} />, "Jumlah"],
    ["an opening invoice", <OpeningInvoiceModal key="o" onClose={nothing} />, "Klien"],
    ["a tax invoice", <TaxModal key="t" row={purchase} onClose={nothing} />, "No. Faktur Pajak"],
  ])("moves to the first refused field of %s", async (name, node, label) => {
    await open(node)
    if (name === "a payment") {
      await type(labelled(label), "")
      labelled(label).blur()
    }
    if (name === "a tax invoice") await type(labelled("Tanggal Faktur"), "2026-12-01")
    await click(button("Simpan"))
    expect(document.activeElement).toBe(labelled(label))
    expect(focused()).toBe("true")
  })

  it("moves to the first refused field of an account", async () => {
    await open(<Accounts />)
    await click(button("Tambah Rekening"))
    await click(button("Simpan"))
    expect(document.activeElement).toBe(labelled("Nama Rekening"))
  })

  it("moves to a field the server refused", async () => {
    vi.mocked(ledgerApi.payInvoice).mockRejectedValue(
      new ApiError(422, problem(422, { fields: { amount: "Melebihi sisa." } }), "x"),
    )
    await open(<PaymentModal bill={bill} onClose={nothing} />)
    await click(button("Simpan"))
    expect(document.activeElement).toBe(labelled("Uang yang Diterima"))
  })

  // Payment stored, answer never came.
  it.each(["receivables", "payables"] as const)(
    "records a payment once when its answer was lost (%s)",
    async (side) => {
      const send = vi.mocked(side === "receivables" ? ledgerApi.payInvoice : ledgerApi.payPurchase)
      send.mockRejectedValue(new Error("putus"))
      const opened = { ...bill, side }
      await open(<PaymentModal bill={opened} onClose={nothing} />)
      await type(labelled(side === "receivables" ? "Uang yang Diterima" : "Jumlah"), "400000")
      await click(button("Simpan"))
      const stored = { ...opened, due: "600000", rowVersion: 2 }
      await rerender(page(<PaymentModal bill={stored} onClose={nothing} />))
      await click(button("Simpan"))
      expect(send.mock.calls.map((c) => c[2])).toEqual([1, 1])
    },
  )

  it("blames nobody when the bill moved on", async () => {
    vi.mocked(ledgerApi.payInvoice).mockRejectedValue(
      new ApiError(409, problem(409, { code: "version_conflict" }), "x"),
    )
    await open(<PaymentModal bill={bill} onClose={nothing} />)
    await click(button("Simpan"))
    const banner = document.querySelector('[role="alert"]')?.textContent
    expect(banner).toContain("mungkin pembayaran ini sudah tercatat")
    expect(banner).not.toContain("orang lain")
  })

  it("asks to open the tax invoice again when the purchase moved on", async () => {
    vi.mocked(ledgerApi.setPurchaseTax).mockRejectedValue(
      new ApiError(409, problem(409, { code: "version_conflict" }), "x"),
    )
    await open(<TaxModal row={purchase} onClose={nothing} />)
    await type(labelled("PPN"), "11000")
    await rerender(page(<TaxModal row={{ ...purchase, rowVersion: 2 }} onClose={nothing} />))
    await click(button("Simpan"))
    expect(vi.mocked(ledgerApi.setPurchaseTax).mock.calls[0][2]).toBe(1)
    const banner = document.querySelector('[role="alert"]')?.textContent
    expect(banner).toContain("Tutup lalu buka lagi")
    expect(banner).not.toContain("pembayaran")
  })

  describe("a return note", () => {
    const sent = { poId: 5, poNumber: "A", returnedOn: "2026-12-20", refundAmount: "222000" }
    const taxed = { ...purchase, taxInvoiceNo: "010", taxInvoiceDate: "2026-12-01" }
    const modal = <ReturnNoteModal row={taxed} onClose={nothing} />

    it("starts at the first return that has no note, and follows the pick", async () => {
      vi.mocked(ledgerApi.purchaseReturns).mockResolvedValue([
        {
          ...sent,
          suggestedPpn: "22000",
          noteNo: "NR-1",
          noteDate: "2026-12-21",
          ppnAmount: "20000",
        },
        { ...sent, poId: 6, poNumber: undefined, suggestedPpn: "11000" },
      ])
      await open(modal)
      expect(labelled("PPN").value).toBe("11.000")
      const select = labelled("Retur") as unknown as HTMLSelectElement
      expect([...select.options].map((o) => o.text)).toEqual([
        "PO A, 20 Des 2026",
        "PO tanpa nomor, 20 Des 2026",
      ])
      await act(async () => {
        select.value = "5"
        select.dispatchEvent(new Event("change", { bubbles: true }))
      })
      expect([labelled("No. Nota Retur").value, labelled("PPN").value]).toEqual(["NR-1", "20.000"])
    })

    it("refuses on the field, then saves the version it opened with", async () => {
      vi.mocked(ledgerApi.purchaseReturns).mockResolvedValue([{ ...sent, suggestedPpn: "22000" }])
      vi.mocked(ledgerApi.setReturnNote).mockRejectedValueOnce(
        new ApiError(422, problem(422, { fields: { ppnAmount: "Terlalu besar." } }), "x"),
      )
      vi.mocked(ledgerApi.setReturnNote).mockRejectedValueOnce(
        new ApiError(409, problem(409, { code: "version_conflict" }), "x"),
      )
      await open(modal)
      await type(labelled("No. Nota Retur"), "NR-2")
      await click(button("Simpan"))
      expect(document.activeElement).toBe(labelled("No. Nota Retur"))
      await type(labelled("Tanggal Nota Retur"), "2026-12-20")
      await click(button("Simpan"))
      expect(document.activeElement).toBe(labelled("PPN"))
      await rerender(page(<ReturnNoteModal row={{ ...taxed, rowVersion: 2 }} onClose={nothing} />))
      await click(button("Simpan"))
      expect(vi.mocked(ledgerApi.setReturnNote).mock.calls[1]).toEqual([
        2,
        5,
        { ppnAmount: "22000", noteNo: "NR-2", noteDate: "2026-12-20" },
        1,
      ])
      expect(document.querySelector('[role="alert"]')?.textContent).toContain(
        "Tutup lalu buka lagi",
      )
    })

    it("says when nothing was returned or nothing could be read", async () => {
      vi.mocked(ledgerApi.purchaseReturns).mockResolvedValue([])
      await open(modal)
      expect(document.body.textContent).toContain("Tidak ada retur di pembelian ini.")
      await unmount()
      vi.mocked(ledgerApi.purchaseReturns).mockRejectedValue(new Error("putus"))
      await open(modal)
      expect(document.body.textContent).toContain("Gagal memuat retur.")
    })
  })

  it("never saves an old account over a colleague's change", async () => {
    const stored = {
      id: 1,
      name: "BCA",
      openingBalance: "1000000",
      openingDate: "2026-12-01",
      isActive: true,
      balance: "1000000",
      rowVersion: 1,
    } as BankAccountRow
    vi.mocked(ledgerApi.accounts).mockResolvedValueOnce([stored])
    vi.mocked(ledgerApi.updateAccount).mockRejectedValue(
      new ApiError(409, problem(409, { code: "version_conflict" }), "x"),
    )
    await open(<Accounts />)
    await click(document.querySelector('[aria-label="Ubah rekening BCA"]') as Element)
    await type(labelled("Nama Rekening"), "BCA Operasional")
    vi.mocked(ledgerApi.accounts).mockResolvedValue([
      { ...stored, openingBalance: "5000000", balance: "5000000", rowVersion: 2 },
    ])
    await click(button("Simpan"))
    expect(document.body.textContent).toContain("Rp5.000.000")
    await click(button("Simpan"))
    expect(vi.mocked(ledgerApi.updateAccount).mock.calls.map((c) => c[2])).toEqual([1, 1])
  })
})
