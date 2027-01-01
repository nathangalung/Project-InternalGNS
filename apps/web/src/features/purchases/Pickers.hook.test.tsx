import { QueryClientProvider } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as clientsApi from "@/features/clients/api"
import * as itemsApi from "@/features/items/api"
import { OpeningInvoiceModal } from "@/features/ledger/OpeningInvoiceModal"
import { PROFIT_FILTERS } from "@/features/profit/list-search"
import ProfitFilter from "@/features/profit/ProfitFilter"
import * as vendorsApi from "@/features/vendors/api"
import { ApiError } from "@/lib/api-client"
import { byRole, mount, type, unmount } from "@/test/dom"
import { testQueryClient, until } from "@/test/query"
import { ItemPicker, VendorPicker } from "./Pickers"

vi.mock("@/features/items/api")
vi.mock("@/features/vendors/api")
vi.mock("@/features/clients/api")

const down = () => Promise.reject(new ApiError(500, null, "internal server error"))

beforeEach(() => {
  vi.mocked(itemsApi.searchItems).mockImplementation(down)
  vi.mocked(vendorsApi.list).mockImplementation(down)
  vi.mocked(clientsApi.search).mockImplementation(down)
  vi.mocked(clientsApi.list).mockResolvedValue({ rows: [], total: 0 })
})
afterEach(unmount)

const nothing = () => {}

describe("a search the server fails", () => {
  it.each<[string, ReactNode, string]>([
    ["ItemPicker", <ItemPicker key="i" value={null} className="" onPick={nothing} />, "produk"],
    ["VendorPicker", <VendorPicker key="v" value={null} className="" onPick={nothing} />, "vendor"],
    [
      "ProfitFilter",
      <ProfitFilter key="p" initialValues={PROFIT_FILTERS} onApply={nothing} onClose={nothing} />,
      "klien",
    ],
    ["OpeningModal", <OpeningInvoiceModal key="o" onClose={nothing} />, "klien"],
  ])("%s says so instead of no match", async (_name, node, what) => {
    await mount(<QueryClientProvider client={testQueryClient()}>{node}</QueryClientProvider>)
    await type(byRole("combobox")[0] as HTMLInputElement, "tali")
    await until(() =>
      expect(byRole("alert").map((a) => a.textContent)).toEqual([`Gagal memuat ${what}.Coba Lagi`]),
    )
    expect(document.body.textContent).not.toContain("Tidak ada hasil")
  })
})
