import { type Section, sectionFromPathname } from "@/lib/rbac"

// Trail lives in router history state.

// A page on the trail.
export type Crumb = {
  // Includes search, so URL filters return
  href: string
  path: string
  label: string
  // History index the link left from
  index?: number
}

// Augmentation needs an interface here.
declare module "@tanstack/react-router" {
  interface HistoryState {
    trail?: Crumb[]
  }
}

// Crumbs kept before the page.
export const TRAIL_CAP = 5

// Router keeps scroll per entry here.
export const MAIN_SCROLL_ID = "main"
export const MAIN_SCROLL_SELECTOR = `[data-scroll-restoration-id="${MAIN_SCROLL_ID}"]`

// Page names by section.
const SECTION_LABEL: Record<Section, string> = {
  dashboard: "Dashboard",
  "dashboard-operations": "Dashboard Operasional",
  "dashboard-finance": "Dashboard Keuangan",
  "dashboard-rankings": "Peringkat Teratas",
  quotation: "Daftar Quotation",
  "purchase-orders": "Daftar Purchase Order",
  invoices: "Catatan Penjualan",
  "cash-entries": "Kas & Bank",
  receivables: "Piutang",
  payables: "Hutang",
  "tax-recap": "Rekap Pajak",
  products: "Produk & Jasa",
  vendors: "Daftar Vendor",
  clients: "Daftar Klien",
  users: "Manajemen Pengguna",
  purchases: "Monitoring Pembelian",
  "purchase-receipts": "Catatan Pembelian",
  "purchase-needs": "Tambah Pembelian",
  stock: "Stok Barang",
  "profit-report": "Laporan Laba",
}

// Lists are named by their section.
export function pageLabel(pathname: string): string {
  return SECTION_LABEL[sectionFromPathname(pathname)]
}

// A page as a crumb.
export function pageCrumb(path: string, label: string): Crumb {
  return { href: path, path, label }
}

// Fallback list for a detail page.
export function listCrumb(path: string): Crumb {
  return pageCrumb(path, pageLabel(path))
}

// A same-origin href on its own path.
function hrefOnPath(href: string, path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//") || !href.startsWith(path)) return false
  const rest = href.slice(path.length)
  return rest === "" || rest.startsWith("?") || rest.startsWith("#")
}

// Keeps only well formed same-origin crumbs.
function toCrumb(raw: unknown): Crumb | null {
  if (typeof raw !== "object" || raw === null) return null
  const { href, path, label, index } = raw as Record<string, unknown>
  if (typeof href !== "string" || typeof path !== "string" || typeof label !== "string") {
    return null
  }
  if (label.trim() === "" || !hrefOnPath(href, path)) return null
  if (index === undefined) return { href, path, label }
  return Number.isInteger(index) ? { href, path, label, index: index as number } : null
}

// Cut at repeats, keep newest TRAIL_CAP.
export function readTrail(state: unknown, currentPath: string): Crumb[] {
  const raw = (state as { trail?: unknown } | null | undefined)?.trail
  if (!Array.isArray(raw)) return []
  const trail = raw.map(toCrumb).filter((c): c is Crumb => c !== null)
  const self = trail.findIndex((c) => c.path === currentPath)
  return (self === -1 ? trail : trail.slice(0, self)).slice(-TRAIL_CAP)
}

// Current page goes last, replacing duplicates.
export function pushTrail(trail: Crumb[], here: Crumb): Crumb[] {
  const before = trail[trail.length - 1]?.path === here.path ? trail.slice(0, -1) : trail
  return [...before, here].slice(-TRAIL_CAP)
}

// Safe only for consecutive history entries.
export function historyDelta(
  trail: Crumb[],
  at: number,
  currentIndex: number | undefined,
): number | null {
  if (currentIndex === undefined || at < 0 || at >= trail.length) return null
  for (let i = at; i < trail.length; i++) {
    if (trail[i].index !== currentIndex - (trail.length - i)) return null
  }
  return at - trail.length
}

export type CrumbTarget =
  { kind: "history"; delta: number } | { kind: "open"; href: string; trail: Crumb[] }

// How to reach a crumb.
export function crumbTarget(
  trail: Crumb[],
  at: number,
  currentIndex: number | undefined,
): CrumbTarget {
  const delta = historyDelta(trail, at, currentIndex)
  if (delta !== null) return { kind: "history", delta }
  return { kind: "open", href: trail[at].href, trail: trail.slice(0, at) }
}
