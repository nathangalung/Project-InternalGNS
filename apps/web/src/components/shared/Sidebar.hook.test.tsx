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
  Link: ({
    children,
    to,
    "aria-current": current,
  }: {
    children: React.ReactNode
    to: string
    "aria-current"?: "page"
  }) => (
    <a href={to} aria-current={current}>
      {children}
    </a>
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
    expect(["Operations", "Records", "Finance", "Master Data"].filter(isOpen)).toEqual([
      "Operations",
    ])
    await click(button("Finance"))
    expect(isOpen("Finance")).toBe(true)
    expect(isOpen("Operations")).toBe(false)
    await click(button("Finance"))
    expect(isOpen("Finance")).toBe(false)
  })

  it("opens the group again on any new page", async () => {
    await mount(<Sidebar />)
    await click(button("Operations"))
    expect(isOpen("Operations")).toBe(false)
    await act(async () => go("/purchase-orders"))
    expect(isOpen("Operations")).toBe(true)
    await act(async () => go("/tax-recap"))
    expect(isOpen("Records")).toBe(true)
  })

  it.each<[Role, number]>([
    ["superadmin", 16],
    ["operational", 10],
    ["operational_input", 9],
    ["finance", 14],
    ["finance_input", 8],
  ])("%s gets %i links, a single link per page", async (who, count) => {
    role = who
    await mount(<Sidebar />)
    expect(links()).toHaveLength(count)
    const pages = [...document.querySelectorAll("nav a")].map((a) => a.getAttribute("href"))
    expect(new Set(pages).size).toBe(count)
    expect(new Set(links()).size).toBe(count)
  })

  it("shows a single item group as a plain link", async () => {
    role = "finance_input"
    await mount(<Sidebar />)
    expect(links().slice(0, 4)).toEqual([
      "Finance Overview",
      "Client POs",
      "Sales Records",
      "Cash & Bank",
    ])
    expect(links()).toContain("Receivables")
    expect(document.querySelectorAll("nav button")).toHaveLength(2)
  })

  it("marks Receivables & Payables on the payables page", async () => {
    pathname = "/payables"
    await mount(<Sidebar />)
    expect(isOpen("Finance")).toBe(true)
    expect(links()).toContain("Receivables & Payables")
    expect(links()).not.toContain("Receivables")
  })

  it.each<Role>(["superadmin", "operational"])(
    "%s finds every purchase page in Purchases",
    async (who) => {
      role = who
      for (pathname of [
        "/purchases/7",
        "/purchases/receipts",
        "/purchase-needs",
        "/purchases/add",
      ]) {
        await mount(<Sidebar />)
        expect(isOpen("Operations")).toBe(true)
        expect(document.querySelector("nav [aria-current=page]")?.textContent).toBe("Purchases")
        expect(links()).not.toContain("Purchase Records")
      }
    },
  )
})
