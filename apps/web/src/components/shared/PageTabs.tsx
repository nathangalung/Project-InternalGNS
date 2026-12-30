import { Link } from "@tanstack/react-router"
import { useMe } from "@/features/auth/hooks"
import { roleCanAccess, type Section } from "@/lib/rbac"
import { chip } from "@/lib/ui"

type Tab = { section: Section; label: string; to: string }

const DASHBOARD: readonly Tab[] = [
  { section: "dashboard", label: "Ringkasan", to: "/" },
  { section: "dashboard-financial", label: "Finansial", to: "/dashboard-financial" },
  { section: "dashboard-operational", label: "Operasional", to: "/dashboard-operational" },
]

const PURCHASES: readonly Tab[] = [
  { section: "purchases", label: "Per PO", to: "/purchases" },
  { section: "purchase-notas", label: "Per Nota", to: "/purchases/notas" },
]

const BILLS: readonly Tab[] = [
  { section: "receivables", label: "Piutang", to: "/receivables" },
  { section: "payables", label: "Hutang", to: "/payables" },
]

// Sibling pages the role opens.
function PageTabs({
  tabs,
  label,
  active,
}: {
  tabs: readonly Tab[]
  label: string
  active: Section
}) {
  const role = useMe().data?.role
  const shown = tabs.filter((t) => roleCanAccess(role, t.section))
  if (shown.length < 2) return null
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2">
      {shown.map((t) => (
        <Link
          key={t.to}
          to={t.to}
          activeOptions={{ exact: true }}
          aria-current={t.section === active ? "page" : undefined}
          className={`${chip(t.section === active)} no-underline`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  )
}

export function DashboardTabs({ active }: { active: Section }) {
  return <PageTabs tabs={DASHBOARD} label="Tampilan Dashboard" active={active} />
}

export function BillTabs({ active }: { active: Section }) {
  return <PageTabs tabs={BILLS} label="Tampilan Piutang dan Hutang" active={active} />
}

export function PurchaseTabs({ active }: { active: Section }) {
  return <PageTabs tabs={PURCHASES} label="Tampilan Pembelian" active={active} />
}
