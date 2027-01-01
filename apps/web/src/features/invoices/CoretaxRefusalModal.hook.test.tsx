import { afterEach, expect, it, vi } from "vitest"
import { mount, unmount } from "@/test/dom"
import CoretaxRefusalModal from "./CoretaxRefusalModal"

vi.mock("@/components/shared/EntityLink", () => ({
  default: ({ kind, id, children }: { kind: string; id?: number; children: React.ReactNode }) => (
    <a href={`/${kind}/${id ?? ""}`}>{children}</a>
  ),
}))

afterEach(unmount)

it("a wrong TKU sends the user to the client", async () => {
  await mount(
    <CoretaxRefusalModal
      refused={[
        {
          invoiceId: 1,
          quotationId: 2,
          invoiceNo: "INV-00001/GNS/I/2027",
          clientId: 7,
          clientName: "PT Contoh",
          reason: "tku_invalid",
        },
      ]}
      onClose={() => {}}
    />,
  )
  expect(document.body.textContent).toContain("Perbaiki Nomor TKU di data klien, lalu ekspor lagi.")
  expect(document.querySelector('a[href="/client/7"]')?.textContent).toBe("PT Contoh")
})
