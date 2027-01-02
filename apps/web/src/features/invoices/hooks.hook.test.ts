import { beforeEach, describe, expect, it, vi } from "vitest"
import { ledgerKeys } from "@/features/ledger/api"
import { ApiError } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import { problem } from "@/test/problem"
import { invalidated, renderQueryHook, seed, settle, until } from "@/test/query"
import type { InvoiceDetail } from "@/types/api"
import * as api from "./api"
import {
  useCancelInvoice,
  useInvoice,
  useInvoiceByQuotation,
  useInvoiceItems,
  useInvoiceSummary,
  useInvoices,
  useReplaceInvoice,
  useSaveInvoiceDescriptions,
  useSendInvoice,
  useUpdateInvoiceDates,
  useUpdateInvoiceRecipient,
  useUpdateInvoiceRounding,
  useUploadInvoiceAttachment,
} from "./hooks"

vi.mock("./api")
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock("@/lib/storage-upload", () => ({
  uploadWithFreshKey: vi.fn(async (presign: () => Promise<{ objectKey: string }>) => {
    return (await presign()).objectKey
  }),
}))

const m = vi.mocked(api)
const invDetail = queryKeys.invoices.detail(4)
const invList = queryKeys.invoices.list()
const dash = queryKeys.dashboard.summary("2026-01-01", "2027-01-01")
const poList = queryKeys.purchaseOrders.list()
const views = [
  invDetail,
  invList,
  dash,
  ledgerKeys.payments("receivables", 4),
  queryKeys.cashEntries.categories(),
]
const next = { id: 9, quotationId: 5, invoiceNo: "INV/2026/IX/002" } as InvoiceDetail
const pdf = (size = 10) =>
  new File([new Uint8Array(size)], "bukti.pdf", { type: "application/pdf" })

beforeEach(() => vi.clearAllMocks())

describe("invoice queries", () => {
  it("lists with the given params and reads the summary", async () => {
    m.list.mockResolvedValue({ rows: [], total: 0 })
    m.summary.mockResolvedValue({} as never)
    const l = renderQueryHook(() => useInvoices({ status: "paid" }))
    const s = renderQueryHook(() => useInvoiceSummary())
    await until(() => {
      expect(l.result.current.isSuccess).toBe(true)
      expect(s.result.current.isSuccess).toBe(true)
    })
    expect(m.list).toHaveBeenCalledWith({ status: "paid" })
  })

  it.each<[string, () => { fetchStatus: string }, () => unknown]>([
    ["items", () => useInvoiceItems(undefined), () => m.listItems],
    ["by quotation", () => useInvoiceByQuotation(0), () => m.getByQuotation],
    ["invoice", () => useInvoice(undefined), () => m.getById],
  ])("does not fetch %s without an id", async (_name, hook, fn) => {
    const { result } = renderQueryHook(hook)
    await until(() => expect(result.current.fetchStatus).toBe("idle"))
    expect(fn()).not.toHaveBeenCalled()
  })

  it("fetches items, the quotation's invoice and the invoice", async () => {
    m.listItems.mockResolvedValue([])
    m.getByQuotation.mockResolvedValue(null)
    m.getById.mockResolvedValue(next)
    const hooks = [
      renderQueryHook(() => useInvoiceItems(4)),
      renderQueryHook(() => useInvoiceByQuotation(5)),
      renderQueryHook(() => useInvoice(9)),
    ]
    await until(() => {
      for (const h of hooks) expect(h.result.current.isSuccess).toBe(true)
    })
    expect(m.listItems).toHaveBeenCalledWith(4)
    expect(m.getByQuotation).toHaveBeenCalledWith(5)
    expect(m.getById).toHaveBeenCalledWith(9)
  })
})

describe("useSendInvoice", () => {
  it("marks the invoice sent and refreshes invoices and dashboard", async () => {
    m.changeStatus.mockResolvedValue(undefined)
    const { qc, result } = renderQueryHook(() => useSendInvoice())
    seed(qc, [...views, poList])
    await settle(() => result.current.mutateAsync(4))
    expect(m.changeStatus).toHaveBeenCalledWith(4, { status: "sent" })
    expect(invalidated(qc, [...views, poList])).toEqual(views)
    expect(toast.success).toHaveBeenCalledWith("Invoice ditandai Dikirim.")
  })

  it("toasts the server reason on failure", async () => {
    m.changeStatus.mockRejectedValue(new ApiError(422, null, "Invoice bukan draf."))
    const { result } = renderQueryHook(() => useSendInvoice())
    await settle(() => result.current.mutateAsync(4))
    expect(toast.error).toHaveBeenCalledWith("Invoice bukan draf.")
  })
})

describe("a move refused because a colleague was first", () => {
  it.each([
    ["send", useSendInvoice, m.changeStatus],
    ["replacement", useReplaceInvoice, m.replace],
  ] as const)("reloads the invoice after a refused %s", async (_, hook, call) => {
    call.mockRejectedValue(new ApiError(422, null, "Perubahan status invoice ini tidak diizinkan."))
    const { qc, result } = renderQueryHook(() => hook())
    seed(qc, [invDetail])
    await settle(() => result.current.mutateAsync(4))
    await until(() => expect(invalidated(qc, [invDetail])).toEqual([invDetail]))
  })
})

describe("replacement", () => {
  // Ubah PO opens before the Pengganti.
  it("cancels without issuing the replacement and refreshes the PO", async () => {
    m.changeStatus.mockResolvedValue(undefined)
    const { qc, result } = renderQueryHook(() => useCancelInvoice())
    seed(qc, [...views, poList])
    await settle(() => result.current.mutateAsync({ id: 4, note: "Salah jumlah" }))
    expect(m.changeStatus).toHaveBeenCalledWith(4, { status: "cancelled", note: "Salah jumlah" })
    expect(m.replace).not.toHaveBeenCalled()
    // Reopened PO lines refresh its read.
    expect(invalidated(qc, [...views, poList])).toEqual([...views, poList])
    expect(toast.success).toHaveBeenCalledWith(
      "Invoice dibatalkan. Perbaiki PO melalui Ubah PO bila perlu, lalu terbitkan invoice pengganti.",
    )
  })

  it("toasts the server reason when the cancel is refused", async () => {
    m.changeStatus.mockRejectedValue(new ApiError(422, null, "Catatan wajib diisi."))
    const { qc, result } = renderQueryHook(() => useCancelInvoice())
    seed(qc, [...views, poList])
    await settle(() => result.current.mutateAsync({ id: 4, note: "" }))
    expect(toast.error).toHaveBeenCalledWith("Catatan wajib diisi.")
    await until(() => expect(invalidated(qc, [...views, poList])).toEqual(views))
  })

  it("names the cancel when it fails without a reason", async () => {
    m.changeStatus.mockRejectedValue(new Error(""))
    const { result } = renderQueryHook(() => useCancelInvoice())
    await settle(() => result.current.mutateAsync({ id: 4, note: "x" }))
    expect(toast.error).toHaveBeenCalledWith("Gagal membatalkan invoice.")
  })

  it("issues a replacement for an already cancelled invoice", async () => {
    m.replace.mockResolvedValue(next)
    const { qc, result } = renderQueryHook(() => useReplaceInvoice())
    seed(qc, [...views, poList])
    await settle(() => result.current.mutateAsync(4))
    expect(qc.getQueryData(queryKeys.invoices.byQuotation(5))).toEqual(next)
    expect(invalidated(qc, [...views, poList])).toEqual([...views, poList])
    expect(toast.success).toHaveBeenCalledWith("Invoice pengganti INV/2026/IX/002 diterbitkan.")
  })

  it("toasts Indonesian copy when the replacement fails", async () => {
    m.replace.mockRejectedValue(new Error(""))
    const { result } = renderQueryHook(() => useReplaceInvoice())
    await settle(() => result.current.mutateAsync(4))
    expect(toast.error).toHaveBeenCalledWith("Gagal menerbitkan invoice pengganti.")
  })

  it("leaves the PO gate gaps to the page", async () => {
    const issues = [
      {
        kind: "line",
        id: 3,
        position: 1,
        message: "Produk 1 (Tali): vendor belum dipilih",
        missing: [],
      },
    ]
    const body = { ...problem(422, { code: "po_incomplete" }), issues }
    m.replace.mockRejectedValue(new ApiError(422, body, "Data belum lengkap."))
    const { result } = renderQueryHook(() => useReplaceInvoice())
    await settle(() => result.current.mutateAsync(4))
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe("useUpdateInvoiceDates", () => {
  const vars = { id: 4, input: { dueDate: "2026-10-01T00:00:00+07:00" }, rowVersion: 2 }

  it("saves with the row version and refreshes", async () => {
    m.updateDates.mockResolvedValue({ rowVersion: 3 })
    const { qc, result } = renderQueryHook(() => useUpdateInvoiceDates())
    seed(qc, views)
    await settle(() => result.current.mutateAsync(vars))
    expect(m.updateDates).toHaveBeenCalledWith(4, vars.input, 2)
    expect(invalidated(qc, views)).toEqual(views)
    expect(toast.success).toHaveBeenCalledWith("Tanggal invoice disimpan.")
  })

  it("reloads a row changed elsewhere and says so in Indonesian", async () => {
    m.updateDates.mockRejectedValue(
      new ApiError(
        409,
        problem(409, {
          code: "version_conflict",
          detail: "Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.",
        }),
        "Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.",
      ),
    )
    const { qc, result } = renderQueryHook(() => useUpdateInvoiceDates())
    seed(qc, views)
    await settle(() => result.current.mutateAsync(vars))
    await until(() => expect(invalidated(qc, views)).toEqual(views))
    expect(toast.error).toHaveBeenCalledWith(
      "Invoice ini baru saja diubah di tempat lain. Periksa tanggalnya lalu simpan lagi.",
    )
  })

  it("shows an untagged conflict without reloading", async () => {
    m.updateDates.mockRejectedValue(
      new ApiError(409, problem(409, { detail: "Konflik lain." }), "Konflik lain."),
    )
    const { qc, result } = renderQueryHook(() => useUpdateInvoiceDates())
    seed(qc, views)
    await settle(() => result.current.mutateAsync(vars))
    expect(toast.error).toHaveBeenCalledWith("Konflik lain.")
    expect(invalidated(qc, views)).toEqual([])
  })

  it("shows any other refusal without reloading", async () => {
    m.updateDates.mockRejectedValue(new ApiError(422, null, "Tanggal invoice terkunci."))
    const { qc, result } = renderQueryHook(() => useUpdateInvoiceDates())
    seed(qc, views)
    await settle(() => result.current.mutateAsync(vars))
    expect(toast.error).toHaveBeenCalledWith("Tanggal invoice terkunci.")
    expect(invalidated(qc, views)).toEqual([])
  })
})

describe("useUploadInvoiceAttachment", () => {
  it("uploads, saves the key and refreshes invoices", async () => {
    m.presignAttachmentUpload.mockResolvedValue({
      uploadUrl: "/u",
      objectKey: "invoices/4/a.pdf",
      expiresAt: 1,
    })
    m.updateAttachment.mockResolvedValue(undefined)
    const { qc, result } = renderQueryHook(() => useUploadInvoiceAttachment())
    seed(qc, [invDetail, dash])
    await settle(() => result.current.mutateAsync({ id: 4, file: pdf() }))
    expect(m.updateAttachment).toHaveBeenCalledWith(4, "invoices/4/a.pdf")
    expect(invalidated(qc, [invDetail, dash])).toEqual([invDetail])
  })

  it("refuses an oversize attachment before uploading", async () => {
    const { result } = renderQueryHook(() => useUploadInvoiceAttachment())
    await settle(() => result.current.mutateAsync({ id: 4, file: pdf(20 * 1024 * 1024 + 1) }))
    expect(m.presignAttachmentUpload).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith("Ukuran lampiran invoice melebihi 20 MB.")
  })

  it("passes a 409 written for the user through", async () => {
    m.presignAttachmentUpload.mockRejectedValue(
      new ApiError(
        409,
        problem(409, { detail: "Invoice sudah dibayar." }),
        "Invoice sudah dibayar.",
      ),
    )
    const { result } = renderQueryHook(() => useUploadInvoiceAttachment())
    await settle(() => result.current.mutateAsync({ id: 4, file: pdf() }))
    expect(toast.error).toHaveBeenCalledWith("Invoice sudah dibayar.")
  })
})

describe("useSaveInvoiceDescriptions", () => {
  const vars = { id: 4, lines: [{ lineId: 9, description: "Warna abu abu" }], rowVersion: 2 }
  const invViews = [invDetail, invList]

  it("saves with the row version, refreshes the invoice and never toasts", async () => {
    m.updateDescriptions.mockResolvedValue({ rowVersion: 3 })
    const { qc, result } = renderQueryHook(() => useSaveInvoiceDescriptions())
    seed(qc, invViews)
    await settle(() => result.current.mutateAsync(vars))
    expect(m.updateDescriptions).toHaveBeenCalledWith(4, vars.lines, 2)
    expect(invalidated(qc, invViews)).toEqual(invViews)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it.each([
    ["a stale version", problem(409, { code: "version_conflict" })],
    ["a filed invoice", problem(409, { detail: "Sudah lunas." })],
  ])("reloads the invoice on %s", async (_, body) => {
    m.updateDescriptions.mockRejectedValue(new ApiError(409, body, "Conflict"))
    const { qc, result } = renderQueryHook(() => useSaveInvoiceDescriptions())
    seed(qc, invViews)
    await settle(() => result.current.mutateAsync(vars))
    await until(() => expect(invalidated(qc, invViews)).toEqual(invViews))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("leaves the page as it is on a field refusal", async () => {
    m.updateDescriptions.mockRejectedValue(new ApiError(422, null, "Terlalu panjang."))
    const { qc, result } = renderQueryHook(() => useSaveInvoiceDescriptions())
    seed(qc, invViews)
    await settle(() => result.current.mutateAsync(vars))
    expect(invalidated(qc, invViews)).toEqual([])
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe("useUpdateInvoiceRecipient", () => {
  const vars = { id: 4, input: { contactId: 7, billToCompany: false }, rowVersion: 2 }
  const invViews = [invDetail, invList]

  it("saves with the row version and refreshes the invoice", async () => {
    m.updateRecipient.mockResolvedValue({ rowVersion: 3 })
    const { qc, result } = renderQueryHook(() => useUpdateInvoiceRecipient())
    seed(qc, invViews)
    await settle(() => result.current.mutateAsync(vars))
    expect(m.updateRecipient).toHaveBeenCalledWith(4, vars.input, 2)
    expect(invalidated(qc, invViews)).toEqual(invViews)
  })

  it.each([
    [409, invViews],
    [422, []],
  ])("on a %i reloads only for a conflict", async (status, want) => {
    m.updateRecipient.mockRejectedValue(new ApiError(status, null, "Ditolak."))
    const { qc, result } = renderQueryHook(() => useUpdateInvoiceRecipient())
    seed(qc, invViews)
    await settle(() => result.current.mutateAsync(vars))
    await until(() => expect(invalidated(qc, invViews)).toEqual(want))
    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe("useUpdateInvoiceRounding", () => {
  const vars = { id: 4, total: "100", rowVersion: 2 }

  it("saves with the row version and refreshes all money", async () => {
    m.updateRounding.mockResolvedValue()
    const { qc, result } = renderQueryHook(() => useUpdateInvoiceRounding())
    seed(qc, views)
    await settle(() => result.current.mutateAsync(vars))
    expect(m.updateRounding).toHaveBeenCalledWith(4, { total: "100" }, 2)
    expect(invalidated(qc, views)).toEqual(views)
  })

  it.each([
    [new ApiError(409, null, "Ditolak."), views],
    [new TypeError("offline"), []],
  ])("reloads after a refusal only", async (err, want) => {
    m.updateRounding.mockRejectedValue(err)
    const { qc, result } = renderQueryHook(() => useUpdateInvoiceRounding())
    seed(qc, views)
    await settle(() => result.current.mutateAsync(vars))
    await until(() => expect(invalidated(qc, views)).toEqual(want))
  })
})
