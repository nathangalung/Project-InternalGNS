import { act, useSyncExternalStore } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { button, click, mount, unmount } from "@/test/dom"
import type { Role } from "@/types/api"
import Sidebar from "./Sidebar"

// Minimal router store, pathname only.
let pathname = "/quotations"
let role: Role = "superadmin"
const listeners = new Set<() => void>()
function go(path: string) {
  pathname = path
  for (const l of listeners) l()
}

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
  useNavigate: () => vi.fn(),
  useRouterState: ({ select }: { select: (s: { location: { pathname: string } }) => unknown }) =>
    select({
      location: {
        pathname: useSyncExternalStore(
          (l) => {
            listeners.add(l)
            return () => listeners.delete(l)
          },
          () => pathname,
        ),
      },
    }),
}))
vi.mock("@/features/auth/hooks", () => ({
  useMe: () => ({ data: { role } }),
  useAuth: () => ({ logout: vi.fn() }),
}))
vi.mock("@/features/users/ChangeOwnPasswordModal", () => ({ default: () => null }))

afterEach(unmount)

const links = () => [...document.querySelectorAll("nav a")].map((a) => a.textContent)
const isOpen = (label: string) => button(label).getAttribute("aria-expanded") === "true"

describe("Sidebar groups", () => {
  beforeEach(() => {
    role = "superadmin"
    pathname = "/quotations"
  })

  it("opens only the group of the page", async () => {
    await mount(<Sidebar />)
    expect(["Operasional", "Pencatatan", "Keuangan", "Master Data"].filter(isOpen)).toEqual([
      "Operasional",
    ])
    await click(button("Keuangan"))
    expect(isOpen("Keuangan")).toBe(true)
    expect(isOpen("Operasional")).toBe(false)
    await click(button("Keuangan"))
    expect(isOpen("Keuangan")).toBe(false)
  })

  it("opens the group again on any new page", async () => {
    await mount(<Sidebar />)
    await click(button("Operasional"))
    expect(isOpen("Operasional")).toBe(false)
    await act(async () => go("/purchase-orders"))
    expect(isOpen("Operasional")).toBe(true)
    await act(async () => go("/purchases/notas"))
    expect(isOpen("Pencatatan")).toBe(true)
  })

  it.each<[Role, number]>([
    ["superadmin", 16],
    ["operational", 10],
    ["operational_input", 9],
    ["finance", 13],
    ["finance_input", 8],
  ])("%s gets %i links", async (who, count) => {
    role = who
    await mount(<Sidebar />)
    expect(links()).toHaveLength(count)
  })

  it("shows a one item group as a plain link", async () => {
    role = "finance_input"
    await mount(<Sidebar />)
    expect(links().slice(0, 4)).toEqual([
      "Dashboard",
      "Purchase Order",
      "Catatan Penjualan",
      "Kas & Bank",
    ])
    expect(links()).toContain("Piutang")
    expect(document.querySelectorAll("nav button")).toHaveLength(2)
  })

  it("keeps Hutang under Piutang & Hutang", async () => {
    pathname = "/payables"
    await mount(<Sidebar />)
    expect(isOpen("Keuangan")).toBe(true)
    expect(links()).toContain("Piutang & Hutang")
    expect(links()).not.toContain("Piutang")
  })

  it("keeps a nota page under Monitoring for operations", async () => {
    role = "operational"
    pathname = "/purchases/7"
    await mount(<Sidebar />)
    expect(isOpen("Operasional")).toBe(true)
    expect(links()).not.toContain("Catatan Pembelian")
  })
})
