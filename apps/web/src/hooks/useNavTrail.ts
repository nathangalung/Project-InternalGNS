import {
  type HistoryState,
  useMatch,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router"
import {
  createContext,
  createElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { type Crumb, crumbTarget, pageLabel, pushTrail, readTrail } from "@/lib/nav-trail"

// Open page name, by path.
type PageName = { path: string; label: string; fallback: Crumb[] }

type PageNameStore = {
  name: PageName | null
  setName: (name: PageName) => void
}

const PageNameContext = createContext<PageNameStore | null>(null)

// Detail pages name their own crumb.
export function PageNameProvider({ children }: { children: ReactNode }) {
  const [name, setName] = useState<PageName | null>(null)
  const value = useMemo(() => ({ name, setName }), [name])
  return createElement(PageNameContext.Provider, { value }, children)
}

// fallback must keep its identity.
export function usePageName(label: string, fallback: Crumb[]): void {
  const setName = useContext(PageNameContext)?.setName
  // Own route, else leaving renames the next page.
  // An index route's match ends in a slash.
  const path = useMatch({ strict: false, select: (m) => m.pathname.replace(/(.)\/$/, "$1") })
  useEffect(() => {
    setName?.({ path, label, fallback })
  }, [setName, path, label, fallback])
}

// The open page's own name, if set.
function useOwnName(pathname: string): PageName | undefined {
  const name = useContext(PageNameContext)?.name
  return name?.path === pathname ? name : undefined
}

// The open page as a crumb.
export function useHere(): Crumb {
  const location = useRouterState({ select: (s) => s.location })
  const { pathname } = location
  const label = useOwnName(pathname)?.label ?? pageLabel(pathname)
  return { href: location.href, path: pathname, label, index: location.state.__TSR_index }
}

// Trail behind the open page.
function useTrail(): Crumb[] {
  const state = useRouterState({ select: (s) => s.location.state })
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  return useMemo(() => readTrail(state, pathname), [state, pathname])
}

// Link state that knows the way back.
export function useTrailState(): HistoryState {
  const trail = useTrail()
  const here = useHere()
  const fallback = useOwnName(here.path)?.fallback
  return useMemo(() => {
    const before = trail.length > 0 ? trail : (fallback ?? [])
    return { trail: pushTrail(before, here) }
  }, [trail, fallback, here])
}

export type NavTrail = {
  // Trail, or fallback when none.
  crumbs: Crumb[]
  // Where Kembali goes
  previous: Crumb
  goTo: (at: number) => void
  back: () => void
  // After save: back along trail, else open.
  leaveTo: (page: Crumb) => void
}

// Fallback is used when opened without trail.
export function useNavTrail(fallback: Crumb[]): NavTrail {
  const router = useRouter()
  const navigate = useNavigate()
  const trail = useTrail()
  const index = useRouterState({ select: (s) => s.location.state.__TSR_index })
  const crumbs = trail.length > 0 ? trail : fallback

  // A closed page never navigates.
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])

  const goTo = useCallback(
    (at: number) => {
      if (!open.current) return
      const target =
        trail.length > 0
          ? crumbTarget(trail, at, index)
          : ({ kind: "open", href: fallback[at].href, trail: fallback.slice(0, at) } as const)
      if (target.kind === "history") router.history.go(target.delta)
      else void navigate({ href: target.href, state: { trail: target.trail } })
    },
    [trail, fallback, index, router, navigate],
  )

  const leaveTo = useCallback(
    (page: Crumb) => {
      if (!open.current) return
      const last = trail.length - 1
      if (last >= 0 && trail[last].path === page.path) goTo(last)
      else void navigate({ href: page.href, state: { trail } })
    },
    [trail, goTo, navigate],
  )

  return {
    crumbs,
    previous: crumbs[crumbs.length - 1],
    goTo,
    back: () => goTo(crumbs.length - 1),
    leaveTo,
  }
}
