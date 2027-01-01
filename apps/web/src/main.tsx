import { CSPProvider } from "@base-ui/react/csp-provider"
import { QueryClientProvider } from "@tanstack/react-query"
import { createRouter, RouterProvider } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import { MAIN_SCROLL_SELECTOR } from "@/lib/nav-trail"
import { queryClient } from "@/lib/query-client"
import { startSession } from "@/lib/session"
import { pasteSingleLine } from "@/lib/single-line"
import { routeTree } from "./routeTree.gen"
// Self-hosted Inter, no blocking request.
import "@fontsource/inter/400.css"
import "@fontsource/inter/500.css"
import "@fontsource/inter/600.css"
import "@fontsource/inter/700.css"
import "./styles/tailwind.css"

// Before the first route restores.
startSession()
document.addEventListener("paste", pasteSingleLine, true)

// The shell scrolls main, not window.
const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  context: { queryClient },
  scrollRestoration: true,
  scrollToTopSelectors: [MAIN_SCROLL_SELECTOR],
})

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router
  }
}

// CSP refuses Base UI inline styles.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CSPProvider disableStyleElements>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </CSPProvider>
  </StrictMode>,
)
