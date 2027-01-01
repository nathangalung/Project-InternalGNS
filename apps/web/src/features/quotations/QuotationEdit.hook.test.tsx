import { onlineManager, QueryClientProvider } from "@tanstack/react-query"
import { act, Component, type ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as authApi from "@/features/auth/api"
import * as clientsApi from "@/features/clients/api"
import * as countriesApi from "@/features/countries/api"
import * as unitsApi from "@/features/units/api"
import { ApiError } from "@/lib/api-client"
import { queryClient } from "@/lib/query-client"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import { button, byRole, click, mount, settle, type, unmount } from "@/test/dom"
import { problem } from "@/test/problem"
import * as quotationsApi from "./api"
import { LOCK_HEARTBEAT_MS } from "./hooks"
import QuotationAdd from "./QuotationAdd"
import QuotationEdit from "./QuotationEdit"

const guard = vi.hoisted(() => ({ dirty: false }))

vi.mock("./api")
vi.mock("@/features/units/api")
vi.mock("@/features/countries/api")
vi.mock("@/features/clients/api")
vi.mock("@/features/auth/api")
vi.mock("@/features/items/api")
vi.mock("@/features/vendors/api")
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock("@/hooks/useNavTrail", () => ({
  useNavTrail: () => ({ leaveTo: vi.fn() }),
  useTrailState: () => ({}),
}))
vi.mock("@/components/shared/NavTrail", () => ({ default: () => null }))
vi.mock("@/hooks/useUnsavedGuard", () => ({
  useUnsavedGuard: (dirty: boolean) => {
    guard.dirty = dirty
    return { blocker: { status: "idle" }, release: vi.fn() }
  },
}))

const q = vi.mocked(quotationsApi)

const line = (over = {}) => ({
  id: 5,
  quotationId: 7,
  lineNumber: 1,
  itemType: "product",
  requestedName: "Baut",
  offeredItemId: 3,
  offeredName: "Baut",
  qty: "1",
  unitId: 1,
  sellingPrice: "2000",
  costPrice: "1000",
  isAvailable: true,
  isChecked: true,
  createdByName: "A",
  ...over,
})

const stored = (over = {}) =>
  ({
    id: 7,
    quotationNo: "Q-00007/GNS/I/2027",
    companyClientId: 1,
    companyClientName: "PT A",
    status: "draft",
    paymentTerms: "30 days",
    validityDays: 14,
    discountPct: "0",
    ppnEnabled: true,
    shippingPpn: true,
    rowVersion: 1,
    allowedTransitions: [],
    canRevise: false,
    locks: [],
    items: [line()],
    ...over,
  }) as never

// Stands for the route boundary.
class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? <p>Terjadi Kesalahan</p> : this.props.children
  }
}

// The client the app uses.
async function show(page: ReactNode) {
  await mount(
    <QueryClientProvider client={queryClient}>
      <Boundary>{page}</Boundary>
    </QueryClientProvider>,
  )
  await settle(50)
}

const open = (step: number) => show(<QuotationEdit quotationId="7" startStep={step} />)

function field(label: string): HTMLInputElement {
  const lbl = [...document.querySelectorAll("label")].find((l) => l.textContent?.includes(label))
  const el = document.getElementById(lbl?.htmlFor ?? "")
  if (!(el instanceof HTMLInputElement)) throw new Error(`no field ${label}`)
  return el
}

const down = new ApiError(502, null, "down")
const taken = (detail: string) => new ApiError(409, problem(409, { code: "edit_locked" }), detail)

const ppn = () =>
  document.querySelector<HTMLInputElement>('[aria-label="Kenakan PPN 12%"]') as HTMLInputElement
const ppnOn = () => ppn().getAttribute("aria-checked") ?? String(ppn().checked)

beforeEach(() => {
  vi.clearAllMocks()
  queryClient.clear()
  const me = { id: 1, role: "superadmin", name: "A" } as never
  vi.mocked(authApi.me).mockResolvedValue(me)
  queryClient.setQueryData(queryKeys.auth.me(), me)
  vi.mocked(unitsApi.list).mockResolvedValue([
    { id: 1, code: "PCS", name: "Piece", aliases: [], isActive: true },
  ] as never)
  vi.mocked(countriesApi.list).mockResolvedValue([])
  vi.mocked(clientsApi.get).mockResolvedValue({ id: 1, name: "PT A", countryCode: "IDN" } as never)
  vi.mocked(clientsApi.list).mockResolvedValue({ rows: [], total: 0 })
  vi.mocked(clientsApi.listContacts).mockResolvedValue([])
  q.get.mockResolvedValue(stored())
  q.lockPart.mockResolvedValue({ part: "", expiresAt: "" })
  q.unlockPart.mockResolvedValue(undefined)
  q.updateHeader.mockResolvedValue(undefined)
  q.listRequests.mockResolvedValue([])
  q.openEvents.mockReturnValue(new Promise(() => undefined))
})
afterEach(unmount)

describe("typed input survives an outage", () => {
  it("keeps the header when a save and its reload fail", async () => {
    await open(4)
    await type(field("Referensi"), "RFQ-1")
    q.updateHeader.mockRejectedValue(down)
    q.get.mockRejectedValue(down)
    await click(button("Simpan"))
    await settle(1500)
    expect(field("Referensi").value).toBe("RFQ-1")
  })

  // Country names are only text.
  it("keeps the page when the country list fails", async () => {
    vi.mocked(countriesApi.list).mockRejectedValue(down)
    await open(4)
    await settle(1500)
    expect(vi.mocked(countriesApi.list)).toHaveBeenCalled()
    expect(document.body.textContent).not.toContain("Terjadi Kesalahan")
  })

  // Nothing is stored yet.
  it("keeps the unsaved wizard when a reconnect refetch fails", async () => {
    await show(<QuotationAdd />)
    const units = queryClient.getQueryCache().find({ queryKey: queryKeys.units.list() })
    units?.setState({ ...units.state, dataUpdatedAt: Date.now() - 600_000 })
    vi.mocked(unitsApi.list).mockRejectedValue(new TypeError("Failed to fetch"))
    await act(async () => {
      onlineManager.setOnline(false)
      onlineManager.setOnline(true)
    })
    await settle(1500)
    expect(vi.mocked(unitsApi.list).mock.calls.length).toBeGreaterThan(1)
    expect(document.body.textContent).toContain("Tambah Quotation Baru")
  })
})

describe("refused header changes", () => {
  it("puts a refused PPN switch back", async () => {
    await open(2)
    expect(ppnOn()).toBe("true")
    q.updateHeader.mockRejectedValue(taken("Sedang diubah oleh Budi."))
    await click(ppn())
    await settle(50)
    expect(q.updateHeader).toHaveBeenCalledTimes(1)
    expect(ppnOn()).toBe("true")
  })

  it("puts a refused discount back", async () => {
    await open(2)
    q.updateHeader.mockRejectedValue(taken("Sedang diubah oleh Budi."))
    await click(button("Tambah Diskon"))
    await settle(50)
    await type(field("Persentase Diskon"), "5")
    await click(button("Simpan Data"))
    await settle(50)
    expect(q.updateHeader.mock.calls[0]?.[1]).toMatchObject({ discountPct: "5" })
    expect(document.body.textContent).not.toContain("Diskon Produk 5%")
  })
})

describe("the claim guards what the form shows", () => {
  it("opens a line as it is stored now", async () => {
    await open(2)
    // Changed while the stream slept.
    q.get.mockResolvedValue(stored({ items: [line({ sellingPrice: "9000" })] }))
    await click(document.querySelector('[aria-label^="Ubah"]') as HTMLElement)
    await settle(50)
    expect(field("Harga Jual").value).toBe("9.000")
  })

  it("says so when the line is gone or cannot be read", async () => {
    await open(2)
    const edit = document.querySelector('[aria-label^="Ubah"]') as HTMLElement
    q.get.mockRejectedValue(down)
    await click(edit)
    await settle(1500)
    expect(toast.error).toHaveBeenLastCalledWith(
      "Gagal memuat data terbaru quotation ini. Coba lagi.",
    )
    q.get.mockResolvedValue(stored({ items: [] }))
    await click(edit)
    await settle(50)
    expect(toast.error).toHaveBeenLastCalledWith("Produk ini sudah dihapus dari draf.")
    expect(byRole("dialog")).toHaveLength(0)
    expect(q.unlockPart).toHaveBeenCalledWith(7, "line:5")
  })

  describe("while a line is still opening", () => {
    const longerDraft = stored({
      items: [
        line(),
        line({ id: 6, lineNumber: 2, requestedName: "Mur", offeredName: "Mur", offeredItemId: 4 }),
      ],
    })
    const edit = (n: number) => document.querySelector(`[aria-label="Ubah produk ${n}"]`) as Element

    // Opens line 1, read pending.
    async function startOpening() {
      q.get.mockResolvedValue(longerDraft)
      await open(2)
      let answer: (v: never) => void = () => undefined
      q.get.mockReturnValue(new Promise((resolve) => (answer = resolve)))
      await click(edit(1))
      return async () => {
        await act(async () => answer(longerDraft))
        await settle(50)
      }
    }

    it("never opens another line over it", async () => {
      const answer = await startOpening()
      await click(edit(2))
      await answer()
      expect(q.lockPart.mock.calls.map((c) => c[1])).toEqual(["line:5"])
      expect(field("Nama Produk Request").value).toBe("Baut")
      await type(field("Jumlah"), "3")
      await click(button("Simpan Perubahan"))
      await settle(50)
      expect(q.updateLine.mock.calls[0]).toMatchObject([7, 5, { requestedName: "Baut", qty: "3" }])
    })

    it("keeps the new product typed meanwhile", async () => {
      const answer = await startOpening()
      await click(button("Tambah Produk"))
      await type(field("Nama Produk Request"), "Tali tambat")
      await answer()
      expect(document.body.textContent).toContain("Tambah Produk ke Quotation")
      expect(field("Nama Produk Request").value).toBe("Tali tambat")
      expect(q.unlockPart).toHaveBeenCalledWith(7, "line:5")
    })
  })

  it("keeps the header closed when its read fails", async () => {
    q.get.mockResolvedValueOnce(stored()).mockRejectedValue(down)
    await open(4)
    await settle(1500)
    expect(toast.error).toHaveBeenCalledWith("Gagal memuat data terbaru quotation ini. Coba lagi.")
    expect(field("Referensi").disabled).toBe(true)
    expect(q.unlockPart).toHaveBeenCalledWith(7, "header")
    expect(q.lockPart).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["its read", () => q.get.mockResolvedValueOnce(stored()).mockRejectedValue(down)],
    ["the claim", () => q.lockPart.mockRejectedValueOnce(down)],
  ])("offers Coba Lagi when %s fails, which opens the header", async (_name, fail) => {
    fail()
    await open(4)
    await settle(1500)
    expect(field("Referensi").disabled).toBe(true)
    q.get.mockResolvedValue(stored())
    await click(button("Coba Lagi"))
    await settle(50)
    expect(field("Referensi").disabled).toBe(false)
    expect(document.body.textContent).not.toContain("belum dapat diubah")
  })

  it("saves the PPN switch over the header as stored now", async () => {
    await open(2)
    q.get.mockResolvedValue(stored({ paymentTerms: "60 days" }))
    await click(ppn())
    await settle(50)
    expect(q.updateHeader.mock.calls[0]?.[1]).toMatchObject({
      ppnEnabled: false,
      paymentTerms: "60 days",
    })
  })
})

describe("a lapsed claim", () => {
  // Another user saved and left.
  async function lapse(changed: object) {
    q.get.mockResolvedValue(stored(changed))
    q.lockPart.mockImplementation((_id, part, renew) =>
      renew ? Promise.reject(taken("Habis.")) : Promise.resolve({ part, expiresAt: "" }),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOCK_HEARTBEAT_MS)
    })
    vi.useRealTimers()
    await settle(50)
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("keeps the typed header and the colleague's other fields", async () => {
    await open(4)
    await type(field("Referensi"), "RFQ-1")
    await lapse({ paymentTerms: "60 days", validityDays: 30 })
    expect(vi.mocked(toast.error).mock.calls[0][0]).toContain("sempat dibuka pengguna lain")
    await click(button("Simpan"))
    await settle(50)
    expect(q.updateHeader.mock.calls[0]?.[1]).toMatchObject({
      clientRefNo: "RFQ-1",
      paymentTerms: "60 days",
      validityDays: 30,
    })
  })

  it("never saves the old header when the reload fails", async () => {
    await open(4)
    await type(field("Referensi"), "RFQ-1")
    q.get.mockRejectedValue(down)
    q.lockPart.mockImplementation((_id, part, renew) =>
      renew ? Promise.reject(taken("Habis.")) : Promise.resolve({ part, expiresAt: "" }),
    )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOCK_HEARTBEAT_MS)
    })
    vi.useRealTimers()
    await settle(50)
    // Still reading, then read failed.
    await click(button("Simpan"))
    await settle(2500)
    await click(button("Simpan"))
    await settle(1500)
    expect(q.updateHeader).not.toHaveBeenCalled()
    expect(new Set(vi.mocked(toast.error).mock.calls.flat())).toEqual(
      new Set(["Gagal memuat data terbaru quotation ini. Coba lagi."]),
    )
    q.get.mockResolvedValue(stored({ paymentTerms: "60 days" }))
    await click(button("Simpan"))
    await settle(50)
    expect(q.updateHeader).not.toHaveBeenCalled()
    await click(button("Simpan"))
    await settle(50)
    expect(q.updateHeader.mock.calls[0]?.[1]).toMatchObject({
      clientRefNo: "RFQ-1",
      paymentTerms: "60 days",
    })
  })

  it("never drops the typed header while the colleague still edits", async () => {
    await open(4)
    await type(field("Referensi"), "RFQ-1")
    q.lockPart.mockRejectedValue(taken("Sedang diubah oleh Budi."))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOCK_HEARTBEAT_MS)
    })
    vi.useRealTimers()
    await settle(50)
    await click(button("Simpan"))
    await settle(50)
    expect(toast.error).toHaveBeenLastCalledWith("Sedang diubah oleh Budi.")
    expect(q.updateHeader).not.toHaveBeenCalled()
    expect(field("Referensi").value).toBe("RFQ-1")
    expect(guard.dirty).toBe(true)
  })

  it("tells the line dialog to open again", async () => {
    await open(2)
    await click(document.querySelector('[aria-label^="Ubah"]') as HTMLElement)
    await settle(50)
    await lapse({ items: [line({ sellingPrice: "9000" })] })
    expect(vi.mocked(toast.error).mock.calls[0][0]).toContain("Tutup lalu buka lagi")
    expect(document.querySelector("main")?.textContent).toContain("9.000")
    expect(byRole("dialog")).toHaveLength(1)
  })
})

describe("the open product dialog", () => {
  it.each([
    ["draft editor", () => open(2)],
    [
      "wizard",
      async () => {
        vi.mocked(clientsApi.list).mockResolvedValue({
          rows: [{ id: 1, name: "PT A", isActive: true }],
          total: 1,
        } as never)
        await show(<QuotationAdd />)
        await click(
          [...document.querySelectorAll("button")].find((b) =>
            b.textContent?.includes("PT A"),
          ) as HTMLElement,
        )
        await settle(50)
        await click(button("Lanjut"))
      },
    ],
  ])("arms the leave guard in the %s", async (_name, start) => {
    await start()
    expect(guard.dirty).toBe(false)
    await click(button("Tambah Produk"))
    await settle(50)
    await type(field("Nama Produk Request"), "Tali tambat 24 mm")
    expect(guard.dirty).toBe(true)
  })
})

it("arms the leave guard once another contact is picked", async () => {
  vi.mocked(clientsApi.listContacts).mockResolvedValue([
    { id: 9, name: "Rina Contoh", email: "rina@example.com", isActive: true },
  ] as never)
  await open(1)
  expect(guard.dirty).toBe(false)
  const rina = [...document.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("Rina Contoh"),
  )
  await click(rina as HTMLElement)
  await settle(50)
  expect(guard.dirty).toBe(true)
})
