import { act } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useMe } from "@/features/auth/hooks"
import * as invoicesApi from "@/features/invoices/api"
import { ApiError } from "@/lib/api-client"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import { problem } from "@/test/problem"
import {
  invalidated,
  renderQueryHook,
  seed,
  settle,
  throwingQueryClient,
  until,
} from "@/test/query"
import type { PoIncompleteProblem, Role } from "@/types/api"
import * as api from "./api"
import {
  type PoSaveResult,
  useCancelDeliveredPo,
  useChangePoClient,
  useChangePoStatus,
  useDeliveryNoteDownload,
  useInvoiceFiled,
  usePoFileUrl,
  usePoHistory,
  usePoItems,
  usePoUpload,
  usePurchaseOrderByQuotation,
  usePurchaseOrders,
  useRemovePoFile,
  useReturnToStock,
  useSaveDeliveryNote,
  useUpdatePoDetails,
  useUpdatePoItems,
  useUploadPoFile,
} from "./hooks"
import type { PoRow } from "./types"

vi.mock("./api")
vi.mock("@/features/invoices/api")
vi.mock("@/features/users/api")
vi.mock("@/features/auth/hooks", () => ({ useMe: vi.fn() }))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock("@/lib/storage-upload", () => ({
  uploadWithFreshKey: vi.fn(async (presign: () => Promise<{ objectKey: string }>) => {
    return (await presign()).objectKey
  }),
}))

const m = vi.mocked(api)
const inv = vi.mocked(invoicesApi)

function signedInAs(role: Role | undefined) {
  vi.mocked(useMe).mockReturnValue({
    data: role ? { id: 1, email: "a@gns.id", name: "A", role } : undefined,
  } as ReturnType<typeof useMe>)
}

const poDetail = queryKeys.purchaseOrders.detail(3)
const poItems = queryKeys.purchaseOrders.items(3)
const invList = queryKeys.invoices.list()
const dash = queryKeys.dashboard.summary("2026-01-01", "2027-01-01")
const quotations = queryKeys.quotations.list()

const versionConflict = () =>
  new ApiError(
    409,
    problem(409, {
      code: "version_conflict",
      detail: "Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.",
    }),
    "Data ini baru saja diubah pengguna lain. Muat ulang lalu coba lagi.",
  )
const lockRefusal = () =>
  new ApiError(
    409,
    problem(409, { code: "po_locked", detail: "Invoice sudah terbit." }),
    "Invoice sudah terbit.",
  )
const numberRefused = () =>
  new ApiError(
    422,
    problem(422, { fields: { poNumber: "No. PO ini sudah dipakai PO lain milik klien ini." } }),
    "Unprocessable",
  )
const pdf = () => new File(["x"], "po.pdf", { type: "application/pdf" })

beforeEach(() => {
  vi.clearAllMocks()
  signedInAs("superadmin")
})

describe("PO queries", () => {
  it("lists with the given params", async () => {
    m.list.mockResolvedValue({ rows: [], total: 0 })
    const { result } = renderQueryHook(() => usePurchaseOrders({ status: "PENDING" }))
    await until(() => expect(result.current.isSuccess).toBe(true))
    expect(m.list).toHaveBeenCalledWith({ status: "PENDING" })
  })

  it.each<[string, () => { fetchStatus: string }, () => unknown]>([
    ["items", () => usePoItems(0), () => m.listItems],
    ["by quotation", () => usePurchaseOrderByQuotation(undefined), () => m.getByQuotation],
    ["history", () => usePoHistory(0), () => m.listHistory],
  ])("does not fetch %s without an id", async (_name, hook, fn) => {
    const { result } = renderQueryHook(hook)
    await until(() => expect(result.current.fetchStatus).toBe("idle"))
    expect(fn()).not.toHaveBeenCalled()
  })

  it("fetches items, the quotation's PO and history for a real id", async () => {
    m.listItems.mockResolvedValue([])
    m.getByQuotation.mockResolvedValue(null)
    m.listHistory.mockResolvedValue([])
    const hooks = [
      renderQueryHook(() => usePoItems(3)),
      renderQueryHook(() => usePurchaseOrderByQuotation(5)),
      renderQueryHook(() => usePoHistory(3)),
    ]
    await until(() => {
      for (const h of hooks) expect(h.result.current.isSuccess).toBe(true)
    })
    expect(m.getByQuotation).toHaveBeenCalledWith(5)
    expect(m.listHistory).toHaveBeenCalledWith(3)
  })

  // purchaseOrders.all reaches the timeline.
  it("keeps the history under the PO prefix", async () => {
    m.listHistory.mockResolvedValue([])
    const { qc, result } = renderQueryHook(() => usePoHistory(3))
    await until(() => expect(result.current.isSuccess).toBe(true))
    await act(() => qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all }))
    expect(m.listHistory).toHaveBeenCalledTimes(2)
  })
})

describe("usePoFileUrl", () => {
  it.each<[string, number | undefined, string | undefined]>([
    ["without an id", undefined, "po/3/a.pdf"],
    ["without a stored file", 3, undefined],
  ])("does not fetch %s", async (_name, id, key) => {
    const { result } = renderQueryHook(() => usePoFileUrl(id, key))
    await until(() => expect(result.current.fetchStatus).toBe("idle"))
    expect(m.presignDownload).not.toHaveBeenCalled()
  })

  // A replaced file asks again.
  it("reads the proxy path per stored file, under the PO's own key", async () => {
    m.presignDownload.mockResolvedValue({
      downloadUrl: "/storage/object?key=a",
      expiresAt: 1,
      fileName: "a.pdf",
    })
    const { qc, result } = renderQueryHook(() => usePoFileUrl(3, "po/3/a.pdf"))
    await until(() => expect(result.current.data?.downloadUrl).toBe("/storage/object?key=a"))
    expect(m.presignDownload).toHaveBeenCalledWith(3)
    await act(() => qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.detail(3) }))
    expect(m.presignDownload).toHaveBeenCalledTimes(2)
  })

  // The preview shows a failure itself.
  it("keeps a failed lookup off the route error boundary", async () => {
    m.presignDownload.mockRejectedValue(new ApiError(404, problem(404), "gone"))
    const { result } = renderQueryHook(() => usePoFileUrl(3, "po/3/a.pdf"), throwingQueryClient())
    await until(() => expect(result.current.isError).toBe(true))
  })
})

describe("useInvoiceFiled", () => {
  it.each<[string, "draft" | "sent" | "paid" | "overdue" | "cancelled" | null, boolean]>([
    ["no invoice", null, false],
    ["draft", "draft", false],
    ["sent", "sent", true],
    ["paid", "paid", true],
    ["overdue", "overdue", true],
    ["cancelled", "cancelled", false],
  ])("reads %s as filed=%s", async (_name, status, want) => {
    inv.getByQuotation.mockResolvedValue(status ? ({ status } as never) : null)
    const { result } = renderQueryHook(() => useInvoiceFiled(5, true))
    await until(() => expect(result.current.data).toBe(want))
  })

  it("does not ask when disabled or without a quotation", async () => {
    const a = renderQueryHook(() => useInvoiceFiled(5, false))
    const b = renderQueryHook(() => useInvoiceFiled(undefined, true))
    await until(() => {
      expect(a.result.current.fetchStatus).toBe("idle")
      expect(b.result.current.fetchStatus).toBe("idle")
    })
    expect(inv.getByQuotation).not.toHaveBeenCalled()
  })

  // Hint only, server enforces lock.
  it("keeps a failed lookup inline instead of throwing", async () => {
    inv.getByQuotation.mockRejectedValue(new ApiError(500, null, "x"))
    const { result } = renderQueryHook(() => useInvoiceFiled(5, true))
    await until(() => expect(result.current.isError).toBe(true))
  })
})

describe("useChangePoStatus", () => {
  // A cancel changes Total Pembelian.
  it("refreshes POs, invoices, dashboard, totals, purchases and profit", async () => {
    m.changeStatus.mockResolvedValue(undefined)
    const { qc, result } = renderQueryHook(() => useChangePoStatus())
    const clientList = queryKeys.clients.list()
    const vendorList = queryKeys.vendors.list()
    const buying = [
      ["purchases", "needs", {}],
      ["profit", "report"],
    ]
    const keys = [poDetail, invList, dash, clientList, vendorList, ...buying, quotations]
    seed(qc, keys)
    await settle(() => result.current.mutateAsync({ id: 3, status: "CANCELLED", note: "Batal" }))
    expect(m.changeStatus).toHaveBeenCalledWith(3, "CANCELLED", "Batal")
    expect(invalidated(qc, keys)).toEqual(keys.slice(0, -1))
  })

  it("leaves the completeness 422 to its modal", async () => {
    const message = "Data klien PT A belum lengkap: NPWP"
    const body: PoIncompleteProblem = {
      ...problem(422, { code: "po_incomplete", detail: message, fields: { "client:1": message } }),
      issues: [
        {
          kind: "client",
          id: 1,
          name: "PT A",
          message,
          missing: [{ code: "client_npwp", label: "NPWP" }],
        },
      ],
    }
    m.changeStatus.mockRejectedValue(new ApiError(422, body, message))
    const { result } = renderQueryHook(() => useChangePoStatus())
    await settle(() => result.current.mutateAsync({ id: 3, status: "ON_PROGRESS" }))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("toasts any other failure", async () => {
    m.changeStatus.mockRejectedValue(
      new ApiError(422, problem(422, { fields: { note: "Wajib." } }), ""),
    )
    const { result } = renderQueryHook(() => useChangePoStatus())
    await settle(() => result.current.mutateAsync({ id: 3, status: "CANCELLED" }))
    expect(toast.error).toHaveBeenCalledWith("Gagal mengubah status PO.")
  })

  it("reloads the PO when a colleague moved it first", async () => {
    m.changeStatus.mockRejectedValue(
      new ApiError(422, problem(422), "Perubahan status PO ini tidak diizinkan."),
    )
    const { qc, result } = renderQueryHook(() => useChangePoStatus())
    seed(qc, [poDetail])
    await settle(() => result.current.mutateAsync({ id: 3, status: "CANCELLED", note: "Batal" }))
    await until(() => expect(invalidated(qc, [poDetail])).toEqual([poDetail]))
  })
})

describe("PO writes", () => {
  // All show number or date.
  it("details save with the row version and refresh every view of them", async () => {
    m.updateDetails.mockResolvedValue(undefined)
    const { qc, result } = renderQueryHook(() => useUpdatePoDetails())
    const keys = [poDetail, dash, invList, ["purchases", "po-progress", {}], ["profit", "report"]]
    seed(qc, [...keys, quotations])
    await settle(() =>
      result.current.mutateAsync({ id: 3, poNumber: "PO-1", poDate: "2026-09-24", rowVersion: 4 }),
    )
    expect(m.updateDetails).toHaveBeenCalledWith(3, { poNumber: "PO-1", poDate: "2026-09-24" }, 4)
    expect(invalidated(qc, [...keys, quotations])).toEqual(keys)
  })

  // Modal shows field refusals.
  it("details leave a field refusal to the form", async () => {
    m.updateDetails.mockRejectedValue(numberRefused())
    const { result } = renderQueryHook(() => useUpdatePoDetails())
    await settle(() =>
      result.current.mutateAsync({ id: 3, poNumber: "PO-1", poDate: "2026-09-24", rowVersion: 4 }),
    )
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("remove file refreshes POs and dashboard", async () => {
    m.removeFile.mockResolvedValue(undefined)
    const { qc, result } = renderQueryHook(() => useRemovePoFile())
    seed(qc, [poDetail, dash, invList])
    await settle(() => result.current.mutateAsync(3))
    expect(invalidated(qc, [poDetail, dash, invList])).toEqual([poDetail, dash])
  })

  it("upload attaches name, size and key, then refreshes POs and dashboard", async () => {
    m.presignUpload.mockResolvedValue({ uploadUrl: "/u", objectKey: "po/3/po.pdf", expiresAt: 1 })
    m.updateFile.mockResolvedValue(undefined)
    const { qc, result } = renderQueryHook(() => useUploadPoFile())
    seed(qc, [poDetail, dash])
    await settle(() => result.current.mutateAsync({ id: 3, file: pdf() }))
    expect(m.updateFile).toHaveBeenCalledWith(3, {
      fileName: "po.pdf",
      fileSize: 1,
      objectKey: "po/3/po.pdf",
    })
    expect(invalidated(qc, [poDetail, dash])).toEqual([poDetail, dash])
  })

  it("upload refuses a disallowed file before storage", async () => {
    const { result } = renderQueryHook(() => useUploadPoFile())
    await settle(() => result.current.mutateAsync({ id: 3, file: new File(["x"], "po.exe") }))
    expect(m.presignUpload).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith(
      "Format dokumen PO tidak didukung. Gunakan: .pdf, .png, .jpg, .jpeg, .webp, .xlsx, .xls.",
    )
  })

  // Line edits move costs.
  it("items save refreshes POs, totals, vendor links, costs and dashboard", async () => {
    m.updateItems.mockResolvedValue({ id: 3, rowVersion: 5 })
    const { qc, result } = renderQueryHook(() => useUpdatePoItems())
    const clientList = queryKeys.clients.list()
    const vendorList = queryKeys.vendors.list()
    const itemDetail = queryKeys.items.detail(9)
    const coverage = ["purchases", "by-po", 3]
    const profit = ["profit", "po", 3]
    const keys = [
      poDetail,
      poItems,
      dash,
      invList,
      clientList,
      vendorList,
      itemDetail,
      coverage,
      profit,
    ]
    seed(qc, keys)
    await settle(() => result.current.mutateAsync({ id: 3, input: {} as never, rowVersion: 4 }))
    expect(m.updateItems).toHaveBeenCalledWith(3, {}, 4)
    expect(invalidated(qc, keys)).toEqual([
      poDetail,
      poItems,
      dash,
      clientList,
      vendorList,
      itemDetail,
      coverage,
      profit,
    ])
  })

  it("a client move saves with the row version and refreshes the PO and the clients", async () => {
    m.changeClient.mockResolvedValue({ id: 3, rowVersion: 6 })
    const { qc, result } = renderQueryHook(() => useChangePoClient())
    const clientList = queryKeys.clients.list()
    const keys = [poDetail, poItems, clientList, dash, invList]
    seed(qc, keys)
    const input = { clientId: 8, contactId: 4 }
    await settle(() => result.current.mutateAsync({ id: 3, input, rowVersion: 5 }))
    expect(m.changeClient).toHaveBeenCalledWith(3, input, 5)
    expect(invalidated(qc, keys)).toEqual([poDetail, poItems, clientList])
  })

  it.each<[string, () => Error, boolean]>([
    ["version conflict", versionConflict, true],
    ["lock refusal", lockRefusal, true],
    ["network failure", () => new TypeError("fetch failed"), false],
  ])("a client move leaves a %s to the dialog", async (_name, err, reloads) => {
    m.changeClient.mockRejectedValue(err())
    const { qc, result } = renderQueryHook(() => useChangePoClient())
    seed(qc, [poDetail])
    await settle(() => result.current.mutateAsync({ id: 3, input: { clientId: 8 }, rowVersion: 5 }))
    expect(toast.error).not.toHaveBeenCalled()
    expect(invalidated(qc, [poDetail])).toEqual(reloads ? [poDetail] : [])
  })

  // The first download issues the number.
  it.each<[string, boolean]>([
    ["download", true],
    ["failed download", false],
  ])(
    "a first delivery note %s is named after its issued number and reloads the PO",
    async (_name, ok) => {
      m.deliveryNoteNumber.mockResolvedValue({ deliveryNoteNumber: "DN-00108/GNS/XI/2026" })
      if (ok) m.downloadDeliveryNote.mockResolvedValue()
      else m.downloadDeliveryNote.mockRejectedValue(new TypeError("fetch failed"))
      const { qc, result } = renderQueryHook(() => useDeliveryNoteDownload())
      seed(qc, [poDetail, dash])
      const run = result.current({ id: 3 })
      if (ok) await settle(() => run)
      else await settle(() => run.catch(() => undefined))
      expect(m.deliveryNoteNumber).toHaveBeenCalledWith(3)
      expect(m.downloadDeliveryNote).toHaveBeenCalledWith(3, "DN-00108_GNS_XI_2026.pdf")
      expect(invalidated(qc, [poDetail, dash])).toEqual([poDetail])
    },
  )

  it("a reprint keeps the stored number without asking", async () => {
    m.downloadDeliveryNote.mockResolvedValue()
    const { result } = renderQueryHook(() => useDeliveryNoteDownload())
    await settle(() => result.current({ id: 3, deliveryNoteNumber: "DN-00107/GNS/XI/2026" }))
    expect(m.deliveryNoteNumber).not.toHaveBeenCalled()
    expect(m.downloadDeliveryNote).toHaveBeenCalledWith(3, "DN-00107_GNS_XI_2026.pdf")
  })

  it("delivery note notes save with the row version and refresh the PO and its lines", async () => {
    m.updateDeliveryNote.mockResolvedValue({ id: 3, rowVersion: 6 })
    const { qc, result } = renderQueryHook(() => useSaveDeliveryNote())
    seed(qc, [poDetail, poItems, dash])
    const notes = [{ lineId: 9, note: "Serahkan ke mualim" }]
    await settle(() => result.current.mutateAsync({ id: 3, notes, rowVersion: 5 }))
    expect(m.updateDeliveryNote).toHaveBeenCalledWith(3, { notes }, 5)
    expect(invalidated(qc, [poDetail, poItems, dash])).toEqual([poDetail, poItems])
  })

  // The dialog shows every refusal.
  it.each<[string, () => Error, boolean]>([
    ["version conflict", versionConflict, true],
    ["lock refusal", lockRefusal, true],
    ["network failure", () => new TypeError("fetch failed"), false],
  ])("delivery note notes leave a %s to the dialog", async (_name, err, reloads) => {
    m.updateDeliveryNote.mockRejectedValue(err())
    const { qc, result } = renderQueryHook(() => useSaveDeliveryNote())
    seed(qc, [poDetail])
    await settle(() => result.current.mutateAsync({ id: 3, notes: [], rowVersion: 5 }))
    expect(toast.error).not.toHaveBeenCalled()
    expect(invalidated(qc, [poDetail])).toEqual(reloads ? [poDetail] : [])
  })

  // Stale version or lock reloads.
  it.each<[string, () => ApiError, string[][]]>([
    ["version conflict", versionConflict, []],
    ["lock refusal", lockRefusal, [["Invoice sudah terbit."]]],
  ])("reloads the PO after a %s", async (_name, err, toasts) => {
    m.updateItems.mockRejectedValue(err())
    const { qc, result } = renderQueryHook(() => useUpdatePoItems())
    seed(qc, [poDetail, dash])
    await settle(() => result.current.mutateAsync({ id: 3, input: {} as never, rowVersion: 4 }))
    // The editor's banner names a conflict.
    expect(vi.mocked(toast.error).mock.calls).toEqual(toasts)
    expect(invalidated(qc, [poDetail, dash])).toEqual([poDetail])
  })

  it.each<
    [string, () => { mutateAsync: (v: never) => Promise<unknown> }, () => void, unknown, string]
  >([
    [
      "details",
      useUpdatePoDetails,
      () => m.updateDetails.mockRejectedValue(new Error("")),
      { id: 3, poNumber: "a", poDate: "b", rowVersion: 1 },
      "Gagal memperbarui detail PO.",
    ],
    [
      "remove",
      useRemovePoFile,
      () => m.removeFile.mockRejectedValue(new Error("")),
      3,
      "Gagal menghapus berkas PO.",
    ],
    [
      "upload",
      useUploadPoFile,
      () => m.presignUpload.mockRejectedValue(new Error("")),
      { id: 3, file: pdf() },
      "Gagal mengunggah berkas PO.",
    ],
    [
      "items",
      useUpdatePoItems,
      () => m.updateItems.mockRejectedValue(new Error("")),
      { id: 3, input: {}, rowVersion: 1 },
      "Gagal memperbarui item PO.",
    ],
  ])("%s toasts Indonesian copy without reloading", async (_name, hook, fail, vars, msg) => {
    fail()
    const { qc, result } = renderQueryHook(hook)
    seed(qc, [poDetail])
    await settle(() => result.current.mutateAsync(vars as never))
    expect(toast.error).toHaveBeenCalledWith(msg)
    expect(invalidated(qc, [poDetail])).toEqual([])
  })
})

describe("usePoUpload", () => {
  const row: PoRow = {
    id: 3,
    quotationId: 5,
    quotationNo: "Q/1",
    poNumber: "PO-1",
    poDate: "2026-09-01T00:00:00+07:00",
    companyClientId: 1,
    client: "PT A",
    date: "",
    total: "0",
    status: "UPLOADED",
    rowVersion: 4,
  }
  // The dialog opened at 2.
  const same = { poNumber: "PO-1", poDate: "2026-09-01", rowVersion: 2 }
  const changed = { ...same, poNumber: "PO-2", poDate: "2026-09-02" }

  beforeEach(() => {
    m.updateDetails.mockResolvedValue(undefined)
    m.presignUpload.mockResolvedValue({ uploadUrl: "/u", objectKey: "k", expiresAt: 1 })
    m.updateFile.mockResolvedValue(undefined)
  })

  async function save(r: PoRow | undefined, file: File | null, details: typeof same) {
    const hook = renderQueryHook(() => usePoUpload(r))
    let res: PoSaveResult = { saved: false, errors: null }
    await act(async () => {
      res = await hook.result.current.save(file, details)
    })
    return { ok: res.saved, errors: res.errors, hook }
  }

  // Details save first, attaching bumps version.
  it("saves changed details before attaching the file", async () => {
    const order: string[] = []
    m.updateDetails.mockImplementation(async () => {
      order.push("details")
    })
    m.updateFile.mockImplementation(async () => {
      order.push("file")
    })
    const { ok } = await save(row, pdf(), changed)
    expect(ok).toBe(true)
    expect(order).toEqual(["details", "file"])
    expect(m.updateDetails).toHaveBeenCalledWith(3, { poNumber: "PO-2", poDate: "2026-09-02" }, 2)
  })

  it("skips the details write when nothing changed", async () => {
    const { ok } = await save(row, pdf(), same)
    expect(ok).toBe(true)
    expect(m.updateDetails).not.toHaveBeenCalled()
    expect(m.updateFile).toHaveBeenCalledTimes(1)
  })

  it("saves details alone when no file is picked", async () => {
    const { ok } = await save(row, null, changed)
    expect(ok).toBe(true)
    expect(m.presignUpload).not.toHaveBeenCalled()
  })

  it("refuses to save without a row", async () => {
    const { ok } = await save(undefined, pdf(), changed)
    expect(ok).toBe(false)
    expect(m.updateDetails).not.toHaveBeenCalled()
  })

  // Refused save reveals the invoice lock.
  it("locks the details of that PO after a lock refusal", async () => {
    m.updateDetails.mockRejectedValue(lockRefusal())
    const { ok, hook } = await save(row, pdf(), changed)
    expect(ok).toBe(false)
    expect(m.updateFile).not.toHaveBeenCalled()
    expect(hook.result.current.detailsLocked).toBe(true)
  })

  it("does not lock after a plain version conflict", async () => {
    m.updateDetails.mockRejectedValue(versionConflict())
    const { ok, errors, hook } = await save(row, null, changed)
    expect(ok).toBe(false)
    expect(errors).toBeNull()
    expect(hook.result.current.detailsLocked).toBe(false)
  })

  // Field refusal returns to modal.
  it("returns a refused number for the form, without attaching", async () => {
    m.updateDetails.mockRejectedValue(numberRefused())
    const { ok, errors, hook } = await save(row, pdf(), changed)
    expect(ok).toBe(false)
    expect(errors).toEqual({
      fields: { poNumber: "No. PO ini sudah dipakai PO lain milik klien ini." },
      banner: null,
    })
    expect(m.updateFile).not.toHaveBeenCalled()
    expect(hook.result.current.detailsLocked).toBe(false)
  })

  it("does not lock the details when the file step is refused", async () => {
    m.updateFile.mockRejectedValue(lockRefusal())
    const { ok, errors, hook } = await save(row, pdf(), same)
    expect(ok).toBe(false)
    expect(errors).toBeNull()
    expect(hook.result.current.detailsLocked).toBe(false)
  })

  // Numberless PO sends typed number.
  it("saves a first number on a PO without a number", async () => {
    const { ok } = await save({ ...row, poNumber: undefined }, null, { ...same, poNumber: "PO-9" })
    expect(ok).toBe(true)
    expect(m.updateDetails).toHaveBeenCalledWith(3, { poNumber: "PO-9", poDate: "2026-09-01" }, 2)
  })

  it("locks the details of a delivered PO once its invoice is filed", async () => {
    inv.getByQuotation.mockResolvedValue({ status: "sent" } as never)
    const { result } = renderQueryHook(() => usePoUpload({ ...row, status: "DELIVERED" }))
    expect(result.current.checking).toBe(true)
    await until(() => expect(result.current.detailsLocked).toBe(true))
    expect(result.current.checking).toBe(false)
    expect(inv.getByQuotation).toHaveBeenCalledWith(5)
  })

  it("locks the details of a cancelled PO", async () => {
    const { result } = renderQueryHook(() => usePoUpload({ ...row, status: "CANCELLED" }))
    await act(async () => {})
    expect(result.current.detailsLocked).toBe(true)
    expect(inv.getByQuotation).not.toHaveBeenCalled()
  })

  it.each<[string, PoRow["status"], Role | undefined]>([
    ["a PO not yet delivered", "ON_PROGRESS", "superadmin"],
    ["a role without invoice access", "DELIVERED", "operational"],
    ["an unknown role", "DELIVERED", undefined],
  ])("does not check the invoice for %s", async (_name, status, role) => {
    signedInAs(role)
    const { result } = renderQueryHook(() => usePoUpload({ ...row, status }))
    await act(async () => {})
    expect(inv.getByQuotation).not.toHaveBeenCalled()
    expect(result.current).toMatchObject({ detailsLocked: false, checking: false })
  })

  it("reports pending while a save runs", async () => {
    let finish: () => void = () => {}
    m.updateFile.mockReturnValue(new Promise<void>((r) => (finish = r)))
    const { result } = renderQueryHook(() => usePoUpload(row))
    let run: Promise<PoSaveResult> = Promise.resolve({ saved: false, errors: null })
    await act(async () => {
      run = result.current.save(pdf(), same)
    })
    await until(() => expect(result.current.isPending).toBe(true))
    await act(async () => {
      finish()
      await run
    })
    await until(() => expect(result.current.isPending).toBe(false))
  })
})

describe("stock returns", () => {
  it("returns a take and refreshes costs", async () => {
    m.returnToStock.mockResolvedValue({ id: 1 } as never)
    const { qc, result } = renderQueryHook(() => useReturnToStock())
    const keys = [["purchases", "by-po", 4], ["profit", "po", 4], ["stock"], ["purchase-orders"]]
    seed(qc, keys)
    await act(() => result.current.mutateAsync({ poItemId: 9, qty: "1" }))
    expect(m.returnToStock).toHaveBeenCalledWith({ poItemId: 9, qty: "1" })
    expect(invalidated(qc, keys)).toEqual(keys)
  })
})

describe("useCancelDeliveredPo", () => {
  const file = new File(["x"], "berita acara.pdf", { type: "application/pdf" })
  const vars = { id: 3, rowVersion: 7, file, input: { reason: "Klien batal", returns: [] } }
  const cancelViews = [poDetail, queryKeys.invoices.all, queryKeys.clients.all]

  beforeEach(() => {
    vi.clearAllMocks()
    m.presignCancelUpload.mockResolvedValue({
      uploadUrl: "/u",
      objectKey: "po/3/cancel/a.pdf",
      expiresAt: 1,
    })
  })

  it("uploads the berita acara, cancels, and refreshes goods and money", async () => {
    m.cancelDelivered.mockResolvedValue()
    const { qc, result } = renderQueryHook(() => useCancelDeliveredPo())
    seed(qc, cancelViews)
    await settle(() => result.current.mutateAsync(vars))
    expect(m.presignCancelUpload).toHaveBeenCalledWith(3, "berita acara.pdf")
    expect(m.cancelDelivered).toHaveBeenCalledWith(
      3,
      { reason: "Klien batal", returns: [], documentKey: "po/3/cancel/a.pdf" },
      7,
    )
    expect(invalidated(qc, cancelViews)).toEqual(cancelViews)
  })

  it.each([
    [409, { code: "version_conflict" }, cancelViews],
    [422, { fields: { reason: "x" } }, []],
  ])("on a %i reloads only for a conflict", async (status, over, want) => {
    m.cancelDelivered.mockRejectedValue(new ApiError(status, problem(status, over), "Ditolak."))
    const { qc, result } = renderQueryHook(() => useCancelDeliveredPo())
    seed(qc, cancelViews)
    await settle(() => result.current.mutateAsync(vars))
    await until(() => expect(invalidated(qc, cancelViews)).toEqual(want))
  })
})
