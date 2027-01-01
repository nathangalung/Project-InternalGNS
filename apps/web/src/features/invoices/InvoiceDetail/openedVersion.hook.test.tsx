import { QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as clientsApi from "@/features/clients/api"
import { ApiError } from "@/lib/api-client"
import { button, click, mount, rerender, settle, type, unmount } from "@/test/dom"
import { problem } from "@/test/problem"
import { testQueryClient } from "@/test/query"
import type { InvoiceDetail } from "@/types/api"
import * as api from "../api"
import RecipientModal from "./RecipientModal"
import RoundingModal from "./RoundingModal"

vi.mock("../api")
vi.mock("@/features/clients/api")

const inv = {
  id: 3,
  companyClientId: 1,
  contactId: 11,
  billToCompany: false,
  total: "1000",
  rounding: "0",
  rowVersion: 7,
} as InvoiceDetail
// What a colleague saved meanwhile.
const changed = { ...inv, billToCompany: true, total: "1002", rounding: "2", rowVersion: 8 }
const stale = new ApiError(409, problem(409, { code: "version_conflict" }), "x")

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.updateRounding).mockRejectedValue(stale)
  vi.mocked(api.updateRecipient).mockRejectedValue(stale)
  vi.mocked(clientsApi.listContacts).mockResolvedValue([{ id: 11, name: "Budi" }] as never)
})
afterEach(unmount)

describe("a dialog still open when the invoice changed", () => {
  it.each([
    ["total", RoundingModal, () => vi.mocked(api.updateRounding)],
    ["recipient", RecipientModal, () => vi.mocked(api.updateRecipient)],
  ] as const)("sends the %s with the version it opened with", async (name, Dialog, save) => {
    const qc = testQueryClient()
    const page = (row: InvoiceDetail) => (
      <QueryClientProvider client={qc}>
        <Dialog inv={row} onClose={() => {}} />
      </QueryClientProvider>
    )
    await mount(page(inv))
    await settle()
    if (name === "total") await type(document.querySelector("input") as HTMLInputElement, "1001")
    await rerender(page(changed))
    await click(button("Simpan"))
    await click(button("Simpan"))
    expect(save().mock.calls.map((c) => c[2])).toEqual([7, 7])
  })
})
