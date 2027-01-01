import { QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ProofLink } from "@/features/ledger/PaymentsCard"
import { ApiError, apiRequest, downloadFile, fetchObjectUrl } from "@/lib/api-client"
import { toast } from "@/lib/toast"
import { button, byRole, click, mount, settle, unmount } from "@/test/dom"
import { testQueryClient } from "@/test/query"

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  apiRequest: vi.fn(),
  downloadFile: vi.fn(async () => {}),
  fetchObjectUrl: vi.fn(),
}))

const downloadUrl = "/storage/object?bucket=invoices&key=invoices%2F4%2Fpayment%2F17-bukti.png"

async function view() {
  await mount(
    <QueryClientProvider client={testQueryClient()}>
      <ProofLink entryId={9} />
    </QueryClientProvider>,
  )
  await click(button("Lihat Bukti"))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(apiRequest).mockResolvedValue({ downloadUrl })
  vi.mocked(fetchObjectUrl).mockReturnValue(new Promise(() => {}))
})
afterEach(unmount)

describe("StoredFileModal", () => {
  it("opens at the click, while the file still loads", async () => {
    await view()
    expect(apiRequest).toHaveBeenCalledWith({ path: "/cash-entries/9/proof/download-url" })
    expect(byRole("dialog")[0].textContent).toContain("Memuat berkas...")
    await click(button("Unduh Berkas"))
    expect(downloadFile).toHaveBeenCalledWith(downloadUrl, "bukti.png")
  })

  it("never calls a file without a name unviewable", async () => {
    vi.mocked(apiRequest).mockReturnValue(new Promise(() => {}))
    await view()
    expect(byRole("dialog")[0].textContent).toContain("Memuat berkas...")
  })

  it("says so when the address fails", async () => {
    const shown = vi.spyOn(toast, "error")
    vi.mocked(apiRequest).mockRejectedValue(new ApiError(404, null, "Berkas tidak ada."))
    await view()
    expect(byRole("alert")[0].textContent).toContain("Gagal memuat berkas.")
    await click(button("Unduh Berkas"))
    await settle()
    expect(shown).toHaveBeenCalledWith("Berkas tidak ada.")
  })
})
