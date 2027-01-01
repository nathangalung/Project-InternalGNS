import { QueryClientProvider } from "@tanstack/react-query"
import { afterEach, expect, it, vi } from "vitest"
import { button, click, mount, settle, unmount } from "@/test/dom"
import { testQueryClient } from "@/test/query"
import type { QuotationItemRequestRow } from "@/types/api"
import * as quotationsApi from "./api"
import ClientRequestsCard from "./ClientRequestsCard"

vi.mock("./api")

afterEach(unmount)

it("scrolls the table inside the card on a phone", async () => {
  vi.mocked(quotationsApi.listRequests).mockResolvedValue([
    {
      id: 1,
      lineNo: 1,
      requestText: "Tali Tambat",
      matchStatus: "pending",
      sourceType: "manual",
      rowVersion: 1,
    } as QuotationItemRequestRow,
  ])
  await mount(
    <QueryClientProvider client={testQueryClient()}>
      <ClientRequestsCard quotationId={5} />
    </QueryClientProvider>,
  )
  await settle(20)
  await click(button("Tampilkan"))
  const table = document.querySelector("table")
  expect(table?.textContent).toContain("Tali Tambat")
  expect(table?.parentElement?.className).toContain("overflow-x-auto")
})
