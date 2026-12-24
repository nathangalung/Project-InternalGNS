import { act, useSyncExternalStore } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { button, click, mount, unmount } from "@/test/dom"
import Sidebar from "./Sidebar"

// Minimal router store, pathname only.
let pathname = "/quotations"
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
  useMe: () => ({ data: { role: "superadmin" } }),
  useAuth: () => ({ logout: vi.fn() }),
}))
vi.mock("@/features/users/ChangeOwnPasswordModal", () => ({ default: () => null }))

afterEach(unmount)

describe("Sidebar groups", () => {
  it("shows headings in Title Case", async () => {
    await mount(<Sidebar />)
    expect(button("Penjualan").className).not.toMatch(/\buppercase\b/)
  })

  it("opens the group again on any new page", async () => {
    go("/quotations")
    await mount(<Sidebar />)
    const heading = button("Penjualan")
    await click(heading)
    expect(heading.getAttribute("aria-expanded")).toBe("false")
    await act(async () => go("/purchase-orders"))
    expect(heading.getAttribute("aria-expanded")).toBe("true")
  })
})
