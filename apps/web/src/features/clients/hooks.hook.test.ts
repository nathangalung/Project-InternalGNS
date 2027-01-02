import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "@/lib/api-client"
import { INLINE_LOOKUP } from "@/lib/query-client"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import {
  invalidated,
  renderQueryHook,
  seed,
  settle,
  throwingQueryClient,
  until,
} from "@/test/query"
import * as api from "./api"
import {
  useClient,
  useClientContacts,
  useClientLogoDownloadUrl,
  useClientRecentQuotations,
  useClientSearch,
  useClients,
  useCreateClient,
  useCreateContact,
  useDeleteClient,
  useDeleteContact,
  useUpdateClient,
  useUpdateContact,
  useUploadClientLogo,
} from "./hooks"

vi.mock("./api")
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock("@/lib/storage-upload", () => ({
  uploadWithFreshKey: vi.fn(async (presign: () => Promise<{ objectKey: string }>) => {
    return (await presign()).objectKey
  }),
}))

const m = vi.mocked(api)
const png = (size = 10) => new File([new Uint8Array(size)], "logo.png", { type: "image/png" })

const detail = queryKeys.clients.detail(7)
const list = queryKeys.clients.list({ limit: 10 })
const contacts = queryKeys.clients.contacts(7)
const others = [
  queryKeys.quotations.list(),
  queryKeys.purchaseOrders.list(),
  queryKeys.invoices.list(),
  queryKeys.dashboard.summary("2026-01-01", "2027-01-01"),
]
const unrelated = queryKeys.units.list()

beforeEach(() => vi.clearAllMocks())

describe("client queries", () => {
  it("lists with the given params", async () => {
    m.list.mockResolvedValue({ rows: [], total: 3 })
    const { result } = renderQueryHook(() => useClients({ q: "a", limit: 5 }))
    await until(() => expect(result.current.data).toEqual({ rows: [], total: 3 }))
    expect(m.list).toHaveBeenCalledWith({ q: "a", limit: 5 })
  })

  it.each([undefined, 0])("does not fetch client %s", async (id) => {
    const { result } = renderQueryHook(() => useClient(id))
    await until(() => expect(result.current.fetchStatus).toBe("idle"))
    expect(m.get).not.toHaveBeenCalled()
  })

  it("fetches a real client", async () => {
    m.get.mockResolvedValue({ id: 7 } as never)
    const { result } = renderQueryHook(() => useClient(7))
    await until(() => expect(result.current.data).toEqual({ id: 7 }))
    expect(m.get).toHaveBeenCalledWith(7)
  })

  it("does not search a blank term", async () => {
    const { result } = renderQueryHook(() => useClientSearch("   "))
    await until(() => expect(result.current.fetchStatus).toBe("idle"))
    expect(m.search).not.toHaveBeenCalled()
  })

  it("searches with its options", async () => {
    m.search.mockResolvedValue([])
    const { result } = renderQueryHook(() => useClientSearch("pt", { limit: 5 }))
    await until(() => expect(result.current.isSuccess).toBe(true))
    expect(m.search).toHaveBeenCalledWith("pt", { limit: 5 })
  })

  // Laporan Laba asks for 10.
  it("never serves a short search to a longer search", async () => {
    m.search.mockImplementation(async (_q, o) => Array(o?.limit).fill({ companyId: 1 }))
    const short = renderQueryHook(() => useClientSearch("pt", { limit: 10 }))
    await until(() => expect(short.result.current.data).toHaveLength(10))
    short.qc.setDefaultOptions({ queries: { staleTime: 30_000 } })
    const long = renderQueryHook(() => useClientSearch("pt", { limit: 40 }), short.qc)
    await until(() => expect(long.result.current.data).toHaveLength(40))
  })

  it("loads contacts only for a real client", async () => {
    m.listContacts.mockResolvedValue([])
    const idle = renderQueryHook(() => useClientContacts(undefined))
    await until(() => expect(idle.result.current.fetchStatus).toBe("idle"))
    const { result } = renderQueryHook(() => useClientContacts(7))
    await until(() => expect(result.current.isSuccess).toBe(true))
    expect(m.listContacts).toHaveBeenCalledTimes(1)
    expect(m.listContacts).toHaveBeenCalledWith(7)
  })

  it("presigns a logo only when it exists", async () => {
    m.presignLogoDownload.mockResolvedValue({ downloadUrl: "u", expiresAt: 1 })
    const none = renderQueryHook(() => useClientLogoDownloadUrl(7, undefined))
    await until(() => expect(none.result.current.fetchStatus).toBe("idle"))
    const noId = renderQueryHook(() => useClientLogoDownloadUrl(undefined, "k"))
    await until(() => expect(noId.result.current.fetchStatus).toBe("idle"))
    expect(m.presignLogoDownload).not.toHaveBeenCalled()
    const { result } = renderQueryHook(() => useClientLogoDownloadUrl(7, "k"))
    await until(() => expect(result.current.data?.downloadUrl).toBe("u"))
  })
})

describe("client writes", () => {
  it("refreshes every client view after a create", async () => {
    m.create.mockResolvedValue({ id: 1 } as never)
    const { qc, result } = renderQueryHook(() => useCreateClient())
    seed(qc, [list, detail, unrelated])
    await settle(() => result.current.mutateAsync({ name: "PT A" }))
    expect(invalidated(qc, [list, detail, unrelated])).toEqual([list, detail])
  })

  // The form shows every failure.
  it.each([new ApiError(422, null, "Nama klien sudah ada."), new ApiError(500, null, "")])(
    "leaves a failed create to the form",
    async (err) => {
      m.create.mockRejectedValue(err)
      const { result } = renderQueryHook(() => useCreateClient())
      await settle(() => result.current.mutateAsync({ name: "PT A" }))
      await until(() => expect(result.current.error).toBe(err))
      expect(toast.error).not.toHaveBeenCalled()
    },
  )

  it("refreshes the documents that print the client name after an update", async () => {
    m.update.mockResolvedValue({ id: 7 } as never)
    const { qc, result } = renderQueryHook(() => useUpdateClient())
    seed(qc, [detail, ...others, unrelated])
    await settle(() =>
      result.current.mutateAsync({
        id: 7,
        input: { name: "PT A", countryCode: "ID", isActive: true },
      }),
    )
    expect(invalidated(qc, [detail, ...others, unrelated])).toEqual([detail, ...others])
  })

  it("leaves a failed update to the form", async () => {
    m.update.mockRejectedValue(new ApiError(422, null, "NPWP tidak valid."))
    const { result } = renderQueryHook(() => useUpdateClient())
    await settle(() =>
      result.current.mutateAsync({
        id: 7,
        input: { name: "A", countryCode: "ID", isActive: true },
      }),
    )
    await until(() => expect(result.current.isError).toBe(true))
    expect(toast.error).not.toHaveBeenCalled()
  })
})

// No detail refetch mid-edit.
describe("contact writes", () => {
  const contactInput = { name: "Budi", countryCode: "ID" }
  type Mutation = () => { mutateAsync: (vars: never) => Promise<unknown> }
  const cases: [string, Mutation, () => void, () => void, unknown, string | null][] = [
    [
      "create",
      () => useCreateContact(),
      () => m.createContact.mockResolvedValue({ id: 3 } as never),
      () => m.createContact.mockRejectedValue(new Error("")),
      { companyId: 7, input: contactInput },
      // Each caller reports it.
      null,
    ],
    [
      "update",
      () => useUpdateContact(),
      () => m.updateContact.mockResolvedValue({ id: 3 } as never),
      () => m.updateContact.mockRejectedValue(new Error("")),
      { companyId: 7, contactId: 3, input: contactInput },
      "Gagal memperbarui narahubung.",
    ],
    [
      "delete",
      () => useDeleteContact(),
      () => m.deleteContact.mockResolvedValue(undefined),
      () => m.deleteContact.mockRejectedValue(new Error("")),
      { companyId: 7, contactId: 3 },
      "Gagal menonaktifkan narahubung.",
    ],
  ]

  it.each(cases)(
    "%s refreshes the contacts, lists and detail of its client",
    async (_n, hook, ok, _f, vars) => {
      ok()
      const { qc, result } = renderQueryHook(hook)
      const otherContacts = queryKeys.clients.contacts(8)
      seed(qc, [contacts, list, detail, otherContacts])
      await settle(() => result.current.mutateAsync(vars as never))
      expect(invalidated(qc, [contacts, list, detail, otherContacts])).toEqual([
        contacts,
        list,
        detail,
      ])
    },
  )

  it.each(cases)(
    "%s reports a failure as its callers need",
    async (_n, hook, _ok, fail, vars, msg) => {
      fail()
      const { result } = renderQueryHook(hook)
      await settle(() => result.current.mutateAsync(vars as never))
      if (msg === null) expect(toast.error).not.toHaveBeenCalled()
      else expect(toast.error).toHaveBeenCalledWith(msg)
    },
  )

  // Form shows it on the email input.
  it.each(cases.slice(1, 2))(
    "%s leaves a taken email to the form",
    async (_n, hook, _ok, _f, vars) => {
      const taken = "Email ini sudah dipakai kontak aktif lain, di klien ini atau klien lain."
      const err = new ApiError(
        422,
        {
          type: "about:blank",
          title: "Unprocessable Entity",
          status: 422,
          fields: { email: taken },
        },
        taken,
      )
      m.updateContact.mockRejectedValue(err)
      const { result } = renderQueryHook(hook)
      await settle(() => result.current.mutateAsync(vars as never))
      expect(toast.error).not.toHaveBeenCalled()
    },
  )
})

describe("useUploadClientLogo", () => {
  it("uploads, saves the key, and refreshes the detail only", async () => {
    m.presignLogoUpload.mockResolvedValue({
      uploadUrl: "/u",
      objectKey: "clients/7/a.png",
      expiresAt: 1,
    })
    m.updateLogo.mockResolvedValue(undefined)
    const { qc, result } = renderQueryHook(() => useUploadClientLogo())
    seed(qc, [detail, list])
    await settle(() => result.current.mutateAsync({ id: 7, file: png() }))
    expect(m.presignLogoUpload).toHaveBeenCalledWith(7, "logo.png")
    expect(m.updateLogo).toHaveBeenCalledWith(7, "clients/7/a.png")
    expect(invalidated(qc, [detail, list])).toEqual([detail])
  })

  // Refused files skip storage.
  it("refuses an invalid file before asking for an upload URL", async () => {
    const { qc, result } = renderQueryHook(() => useUploadClientLogo())
    seed(qc, [detail])
    await settle(() => result.current.mutateAsync({ id: 7, file: png(3 * 1024 * 1024) }))
    expect(m.presignLogoUpload).not.toHaveBeenCalled()
    expect(toast.error).toHaveBeenCalledWith("Ukuran logo klien melebihi 2 MB.")
    expect(invalidated(qc, [detail])).toEqual([])
  })

  it("keeps the old logo when saving the key fails", async () => {
    m.presignLogoUpload.mockResolvedValue({ uploadUrl: "/u", objectKey: "k", expiresAt: 1 })
    m.updateLogo.mockRejectedValue(new Error(""))
    const { qc, result } = renderQueryHook(() => useUploadClientLogo())
    seed(qc, [detail])
    await settle(() => result.current.mutateAsync({ id: 7, file: png() }))
    expect(toast.error).toHaveBeenCalledWith("Gagal mengunggah logo.")
    expect(invalidated(qc, [detail])).toEqual([])
  })
})

describe("useClientRecentQuotations", () => {
  it("loads the newest quotations only for a real record", async () => {
    m.listRecentQuotations.mockResolvedValue([])
    const idle = renderQueryHook(() => useClientRecentQuotations(undefined))
    await until(() => expect(idle.result.current.fetchStatus).toBe("idle"))
    const { result } = renderQueryHook(() => useClientRecentQuotations(7))
    await until(() => expect(result.current.data).toEqual([]))
    expect(m.listRecentQuotations).toHaveBeenCalledTimes(1)
    expect(m.listRecentQuotations).toHaveBeenCalledWith(7)
  })

  // Section shows its error.
  it("keeps a failure out of the route error boundary", async () => {
    m.listRecentQuotations.mockRejectedValue(new Error("502"))
    const { result } = renderQueryHook(() => useClientRecentQuotations(7), throwingQueryClient())
    await until(() => expect(result.current.isError).toBe(true))
  })
})

// The contacts card shows its error.
describe("useClientContacts failure", () => {
  it("keeps a failure out of the route error boundary", async () => {
    m.listContacts.mockRejectedValue(new Error("502"))
    const { result } = renderQueryHook(() => useClientContacts(7), throwingQueryClient())
    await until(() => expect(result.current.isError).toBe(true))
  })
})

// Wizard keeps its lines.
describe("wizard client lookups", () => {
  const fail = new Error("502")
  const cases: [string, () => void, () => { isError: boolean }][] = [
    ["list", () => m.list.mockRejectedValue(fail), () => useClients({ limit: 50 }, INLINE_LOOKUP)],
    [
      "search",
      () => m.search.mockRejectedValue(fail),
      () => useClientSearch("pt", { limit: 30 }, INLINE_LOOKUP),
    ],
    ["detail", () => m.get.mockRejectedValue(fail), () => useClient(7, INLINE_LOOKUP)],
  ]

  it.each(cases)("%s keeps a failure out of the route error boundary", async (_n, arm, hook) => {
    arm()
    const { result } = renderQueryHook(hook, throwingQueryClient())
    await until(() => expect(result.current.isError).toBe(true))
  })
})

describe("useDeleteClient", () => {
  // Open detail is not refetched into 404.
  it("marks every client view stale, refetches none, and confirms", async () => {
    m.get.mockResolvedValue({ id: 7 } as never)
    m.remove.mockResolvedValue(undefined)
    const { qc, result } = renderQueryHook(() => ({
      client: useClient(7),
      remove: useDeleteClient(),
    }))
    await until(() => expect(result.current.client.data).toEqual({ id: 7 }))
    seed(qc, [list, unrelated])
    await settle(() => result.current.remove.mutateAsync(7))
    expect(m.remove).toHaveBeenCalledWith(7)
    expect(invalidated(qc, [detail, list, unrelated])).toEqual([detail, list])
    expect(m.get).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith("Klien dihapus permanen.")
  })

  // The dialog shows every failure.
  it("leaves a refused delete to the dialog", async () => {
    m.remove.mockRejectedValue(
      new ApiError(409, null, "Klien ini sudah dipakai di 1 quotation. Nonaktifkan saja."),
    )
    const { result } = renderQueryHook(() => useDeleteClient())
    await settle(() => result.current.mutateAsync(7))
    await until(() => expect(result.current.isError).toBe(true))
    expect(toast.error).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })
})
