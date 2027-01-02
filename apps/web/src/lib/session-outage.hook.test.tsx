import { QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router"
import { afterEach, expect, it, vi } from "vitest"
import { queryClient } from "@/lib/query-client"
import { installBrowser } from "@/test/browser-tabs"
import { button, click, mount, unmount } from "@/test/dom"
import { until } from "@/test/query"
import { routeTree } from "../routeTree.gen"

afterEach(async () => {
  await unmount()
  vi.unstubAllGlobals()
})

async function open(path: string) {
  const router = createRouter({
    routeTree,
    context: { queryClient },
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  await mount(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  )
  return router
}

it("shows the login form while the API is down", async () => {
  installBrowser()
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }))
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("", { status: 502 })),
  )
  await open("/login")
  await until(() => expect(document.querySelector('input[type="password"]')).not.toBeNull())
  expect(document.body.textContent).not.toContain("Terjadi Kesalahan")
})

it("survives an API restart without a login", async () => {
  installBrowser()
  let up = false
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }))
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (!up) return new Response("", { status: 502 })
      if (url.endsWith("/auth/refresh")) return Response.json({ token: "a2" })
      if (url.endsWith("/auth/me")) return Response.json({ id: 1, name: "Ani", role: "superadmin" })
      return Response.json([])
    }),
  )
  const router = await open("/")
  await until(() => expect(document.body.textContent).toContain("Terjadi Kesalahan"))
  expect(router.state.location.pathname).toBe("/")
  // Focus clears the top bar.
  expect(document.querySelector("main main")?.className).toContain("max-lg:scroll-pt-14")
  up = true
  await click(button("Coba Lagi"))
  await until(() => expect(document.body.textContent).not.toContain("Terjadi Kesalahan"))
  expect(document.body.textContent).toContain("Ani")
  expect(router.state.location.pathname).toBe("/dashboard/operations")
})
