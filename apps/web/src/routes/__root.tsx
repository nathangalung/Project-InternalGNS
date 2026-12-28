import type { QueryClient } from "@tanstack/react-query"
import { createRootRouteWithContext, Outlet } from "@tanstack/react-router"
import RouteErrorFallback from "@/components/shared/RouteErrorFallback"
import RouteNotFound from "@/components/shared/RouteNotFound"
import ToastViewport from "@/components/shared/ToastViewport"

type RouterContext = { queryClient: QueryClient }

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: RouteNotFound,
  errorComponent: ({ error, reset }) => <RouteErrorFallback error={error} reset={reset} />,
})

function RootLayout() {
  return (
    <>
      <Outlet />
      <ToastViewport />
    </>
  )
}
