import { Link, useNavigate, useRouterState } from "@tanstack/react-router"
import { useEffect, useId, useRef, useState } from "react"
import { useAuth, useMe } from "@/features/auth/hooks"
import ChangeOwnPasswordModal from "@/features/users/ChangeOwnPasswordModal"
import { ROLE_LABEL } from "@/features/users/helpers"
import { roleCanAccess, type Section, sectionFromPathname } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import type { Role } from "@/types/api"

const logoImg = "/logo.png"

type NavItem = { label: string; page: Section; to: string; hiddenFor?: readonly Role[] }

type NavGroup = { label: string; icon: string; items: readonly NavItem[] }

const OPS: readonly Role[] = ["operational", "operational_input"]

const HEADS: readonly Role[] = ["superadmin", "finance"]

// Five items at most each.
const navGroups: readonly NavGroup[] = [
  { label: "Dashboard", icon: "grid", items: [{ label: "Dashboard", page: "dashboard", to: "/" }] },
  {
    label: "Operasional",
    icon: "shopping-cart",
    items: [
      { label: "Quotation", page: "quotation", to: "/quotations" },
      { label: "Purchase Order", page: "purchase-orders", to: "/purchase-orders" },
      { label: "Tambah Pembelian", page: "purchase-needs", to: "/purchase-needs" },
      { label: "Monitoring Pembelian", page: "purchases", to: "/purchases" },
      { label: "Stok Barang", page: "stock", to: "/stock" },
    ],
  },
  {
    label: "Pencatatan",
    icon: "receipt",
    items: [
      // Operations reach it from Monitoring.
      {
        label: "Catatan Pembelian",
        page: "purchase-notas",
        to: "/purchases/notas",
        hiddenFor: OPS,
      },
      { label: "Catatan Penjualan", page: "invoices", to: "/invoices" },
      { label: "Rekap Pajak", page: "tax-recap", to: "/tax-recap" },
    ],
  },
  {
    label: "Keuangan",
    icon: "wallet",
    items: [
      { label: "Kas & Bank", page: "cash-entries", to: "/cash-entries" },
      {
        label: "Piutang & Hutang",
        page: "receivables",
        to: "/receivables",
        hiddenFor: ["finance_input"],
      },
      { label: "Piutang", page: "receivables", to: "/receivables", hiddenFor: HEADS },
      { label: "Laporan Laba", page: "profit-report", to: "/profit-report" },
    ],
  },
  {
    label: "Master Data",
    icon: "package",
    items: [
      { label: "Produk & Jasa", page: "products", to: "/products" },
      { label: "Vendor", page: "vendors", to: "/vendors" },
      { label: "Klien", page: "clients", to: "/clients" },
    ],
  },
  {
    label: "Manajemen Pengguna",
    icon: "settings",
    items: [{ label: "Manajemen Pengguna", page: "users", to: "/users" }],
  },
]

// Pages lit under another item.
const SHOWN_UNDER: Partial<Record<Section, Section>> = {
  "dashboard-financial": "dashboard",
  "dashboard-operational": "dashboard",
  "purchase-notas": "purchases",
  payables: "receivables",
}

const iconWrap =
  "h-4 w-4 flex-shrink-0 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:fill-none [&_svg]:stroke-current [&_svg]:[stroke-width:1.8] [&_svg]:[stroke-linecap:round] [&_svg]:[stroke-linejoin:round]"

function NavIcon({ name }: { name: string }) {
  const icons: Record<string, React.ReactElement> = {
    receipt: (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M4 2v20l3-2 3 2 2-2 2 2 3-2 3 2V2l-3 2-3-2-2 2-2-2-3 2z" />
        <line x1="8" y1="9" x2="16" y2="9" />
        <line x1="8" y1="13" x2="16" y2="13" />
      </svg>
    ),
    wallet: (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M20 7H5a2 2 0 0 1 0-4h13v4" />
        <path d="M3 5v14a2 2 0 0 0 2 2h15V7" />
        <circle cx="16" cy="14" r="1" />
      </svg>
    ),
    grid: (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <rect x="3" y="3" width="7" height="7" />
        <rect x="14" y="3" width="7" height="7" />
        <rect x="3" y="14" width="7" height="7" />
        <rect x="14" y="14" width="7" height="7" />
      </svg>
    ),
    "shopping-cart": (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle cx="9" cy="21" r="1" />
        <circle cx="20" cy="21" r="1" />
        <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
      </svg>
    ),
    package: (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <line x1="16.5" y1="9.4" x2="7.5" y2="4.21" />
        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
        <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
        <line x1="12" y1="22.08" x2="12" y2="12" />
      </svg>
    ),
    settings: (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    ),
  }
  return <span className={iconWrap}>{icons[name]}</span>
}

const iconBtn = `flex items-center justify-center [&_svg]:fill-none [&_svg]:stroke-current [&_svg]:[stroke-linecap:round] ${ui.focusRingDark}`

export default function Sidebar() {
  const { data: me } = useMe()
  const navigate = useNavigate()
  const { logout } = useAuth()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [changingPassword, setChangingPassword] = useState(false)
  const drawerId = useId()
  const asideRef = useRef<HTMLElement>(null)
  const menuBtnRef = useRef<HTMLButtonElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const wasOpen = useRef(false)

  // Escape closes, focus returns unless moved.
  useEffect(() => {
    if (drawerOpen) {
      wasOpen.current = true
      closeBtnRef.current?.focus()
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") setDrawerOpen(false)
      }
      document.addEventListener("keydown", onKey)
      return () => document.removeEventListener("keydown", onKey)
    }
    if (!wasOpen.current) return
    wasOpen.current = false
    const active = document.activeElement
    if (active === document.body || asideRef.current?.contains(active)) {
      menuBtnRef.current?.focus()
    }
  }, [drawerOpen])

  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const section = sectionFromPathname(pathname)

  const visibleGroups = navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          roleCanAccess(me?.role, item.page) && !(me?.role && item.hiddenFor?.includes(me.role)),
      ),
    }))
    .filter((group) => group.items.length > 0)
  const listed = visibleGroups.some((g) => g.items.some((i) => i.page === section))
  // Highlight follows the router, detail routes included.
  const activeSection = listed ? section : (SHOWN_UNDER[section] ?? section)
  const activeGroup = visibleGroups.find((g) =>
    g.items.some((i) => i.page === activeSection),
  )?.label

  // One group open at a time
  const [openGroup, setOpenGroup] = useState<string>()
  // biome-ignore lint/correctness/useExhaustiveDependencies: any new page reopens its group
  useEffect(() => setOpenGroup(activeGroup), [activeGroup, pathname])

  function openChangePassword() {
    setDrawerOpen(false)
    setChangingPassword(true)
  }

  function handleLogout() {
    logout()
    void navigate({ to: "/login" })
  }

  function navLink(item: NavItem, icon?: string) {
    return (
      <Link
        key={item.to}
        to={item.to}
        // The section decides, not the prefix.
        activeOptions={{ exact: true }}
        aria-current={item.page === activeSection ? "page" : undefined}
        className={`flex w-full items-center gap-2 whitespace-nowrap rounded-md py-2 text-left text-sm font-medium no-underline transition-colors ${ui.focusRingDark} ${
          icon ? "pl-3" : "pl-9"
        } ${
          item.page === activeSection
            ? "rounded-r-none border-r-[3px] border-primary-400 bg-primary-600/15 pr-[calc(0.75rem-3px)] text-primary-400 hover:bg-primary-600/20 hover:text-primary-300"
            : "pr-3 text-dark-400 hover:bg-dark-800 hover:text-dark-200"
        }`}
        onClick={() => setDrawerOpen(false)}
      >
        {icon && <NavIcon name={icon} />}
        {item.label}
      </Link>
    )
  }

  return (
    <>
      {/* Mobile top bar */}
      <header className="fixed inset-x-0 top-0 z-[90] flex h-14 items-center gap-3 bg-dark-900 px-4 lg:hidden">
        <button
          ref={menuBtnRef}
          type="button"
          className={`${iconBtn} text-dark-200`}
          onClick={() => setDrawerOpen(true)}
          aria-label="Buka menu"
          aria-expanded={drawerOpen}
          aria-controls={drawerId}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" strokeWidth="2">
            <line x1="3" y1="6" x2="21" y2="6" />
            <line x1="3" y1="12" x2="21" y2="12" />
            <line x1="3" y1="18" x2="21" y2="18" />
          </svg>
        </button>
        <img src={logoImg} className="h-6 w-6 object-contain" alt="GNS" />
        <span className="text-sm font-semibold text-white">PT Global Niaga Sakti</span>
      </header>

      {/* Drawer scrim */}
      {drawerOpen && (
        <button
          type="button"
          className="fixed inset-0 z-[100] cursor-pointer bg-dark-900/50 lg:hidden"
          aria-label="Tutup menu"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      {/* Hidden when closed, out of tab order */}
      <aside
        ref={asideRef}
        id={drawerId}
        className={`fixed left-0 top-0 z-[100] flex h-screen w-[220px] flex-shrink-0 flex-col overflow-y-auto bg-dark-900 py-5 motion-reduce:transition-none lg:visible lg:translate-x-0 ${
          drawerOpen
            ? "translate-x-0 shadow-lg transition-[transform,translate,scale,rotate]"
            : "-translate-x-full max-lg:invisible lg:shadow-none transition-[transform,translate,scale,rotate,visibility]"
        }`}
      >
        <div className="mb-6 flex items-center gap-2 px-4">
          <img src={logoImg} className="h-7 w-7 object-contain" alt="GNS" />
          <div className="flex flex-col gap-0.5">
            <h2 className="text-sm font-bold leading-tight text-white">PT Global Niaga Sakti</h2>
            <span className="text-caption leading-tight text-dark-400">Admin Panel</span>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className={`${iconBtn} ml-auto h-8 w-8 rounded-sm bg-white/[0.06] text-dark-300 lg:hidden`}
            onClick={() => setDrawerOpen(false)}
            aria-label="Tutup menu"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <nav className="flex flex-1 flex-col gap-1 px-3">
          {visibleGroups.map((group, gi) => {
            if (group.items.length === 1) return navLink(group.items[0], group.icon)
            const open = group.label === openGroup
            const listId = `${drawerId}-group-${gi}`
            return (
              <div key={group.label} className="flex flex-col gap-1">
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={listId}
                  onClick={() => setOpenGroup(open ? undefined : group.label)}
                  className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium transition-colors hover:bg-dark-800 hover:text-dark-200 ${ui.focusRingDark} ${
                    group.label === activeGroup ? "text-white" : "text-dark-400"
                  }`}
                >
                  <NavIcon name={group.icon} />
                  {group.label}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    width="12"
                    height="12"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    className={`ml-auto transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
                  >
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>
                <div id={listId} className={`${open ? "flex" : "hidden"} flex-col gap-1`}>
                  {group.items.map((item) => navLink(item))}
                </div>
              </div>
            )
          })}
        </nav>

        <div className="group mx-3 mb-3 mt-auto flex items-center gap-2.5 rounded-md border border-primary-600/25 bg-dark-900/85 px-3 py-2.5 transition-colors hover:border-primary-600/45 hover:bg-dark-900">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="text-caption [overflow-wrap:anywhere] font-semibold leading-tight text-white">
              {me?.name ?? ""}
            </div>
            <div className="text-[10px] font-semibold uppercase leading-tight tracking-wide text-dark-400">
              {me?.role ? ROLE_LABEL[me.role] : ""}
            </div>
          </div>
          <button
            type="button"
            className={`${iconBtn} h-[30px] w-[30px] flex-shrink-0 rounded-md border border-white/[0.06] bg-white/[0.04] text-dark-400 transition-colors hover:border-primary-400/40 hover:bg-primary-600/20 hover:text-primary-300`}
            onClick={openChangePassword}
            title="Ubah Kata Sandi"
            aria-label="Ubah Kata Sandi"
            aria-haspopup="dialog"
          >
            <svg
              viewBox="0 0 24 24"
              width="16"
              height="16"
              strokeWidth="2"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="11" width="18" height="11" rx="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
          </button>
          <button
            type="button"
            className={`${iconBtn} h-[30px] w-[30px] flex-shrink-0 rounded-md border border-white/[0.06] bg-white/[0.04] text-dark-400 transition-colors hover:border-red-600/40 hover:bg-red-600/20 hover:text-red-300`}
            onClick={handleLogout}
            title="Keluar"
            aria-label="Keluar"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              width="16"
              height="16"
              strokeWidth="2"
              strokeLinejoin="round"
            >
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
          </button>
        </div>
      </aside>

      {/* Outside aside, its transform traps fixed overlays */}
      {changingPassword && <ChangeOwnPasswordModal onClose={() => setChangingPassword(false)} />}
    </>
  )
}
