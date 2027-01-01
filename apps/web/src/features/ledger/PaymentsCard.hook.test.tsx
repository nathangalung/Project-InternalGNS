import { afterEach, expect, it, vi } from "vitest"
import { mount, unmount } from "@/test/dom"
import PaymentsCard from "./PaymentsCard"

const shown = vi.hoisted(() => ({ role: "finance", payments: [] as unknown[] }))
vi.mock("@/features/auth/hooks", () => ({ useMe: () => ({ data: { role: shown.role } }) }))
vi.mock("./hooks", () => ({ usePayments: () => ({ data: shown.payments }) }))

const doc = { id: 1, no: "INV-1", party: "PT Uji", total: "1000", rowVersion: 1 }

afterEach(unmount)

it.each([
  [
    "a paid invoice without payments",
    "receivables",
    false,
    "1000",
    ["Sudah lunas sebelum pembayaran dicatat di halaman ini."],
  ],
  [
    "an open invoice",
    "receivables",
    true,
    "1000",
    ["Sisa Rp1.000 dari Rp1.000.", "Belum ada pembayaran yang dicatat."],
  ],
  ["a nota without prices", "payables", true, "0", ["Belum ada yang perlu dibayar."]],
] as const)("says where %s stands", async (_name, side, payable, total, want) => {
  await mount(<PaymentsCard side={side} doc={{ ...doc, total }} payable={payable} />)
  expect([...document.querySelectorAll("p")].map((p) => p.textContent)).toEqual(want)
})

// An overpaid client, by role.
it.each([
  ["finance", ["Catat Uang Kembali"]],
  ["finance_input", []],
])("lets only the finance head return money (%s)", async (role, want) => {
  Object.assign(shown, {
    role,
    payments: [
      { id: 1, entryDate: "2027-01-02", direction: "in", amount: "600", pphAmount: "40" },
      { id: 2, entryDate: "2027-01-02", direction: "out", amount: "100", pphAmount: "0" },
    ],
  })
  await mount(<PaymentsCard side="receivables" doc={doc} payable cancelled />)
  // The withheld PPh never returns.
  expect(document.body.textContent).toContain("Lebih bayar Rp500, harus dikembalikan ke klien.")
  const offered = [...document.querySelectorAll("button")].map((b) => b.textContent)
  expect(offered.filter((b) => b?.startsWith("Catat"))).toEqual(want)
})
