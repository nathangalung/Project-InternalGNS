import { Link } from "@tanstack/react-router"
import { useMe } from "@/features/auth/hooks"
import { roleCanAccess, type Section } from "@/lib/rbac"
import { pageTab } from "@/lib/ui"

type Tab = { section: Section; label: string; to: string }

const PURCHASES: readonly Tab[] = [
  { section: "purchases", label: "Per PO", to: "/purchases" },
  { section: "purchase-receipts", label: "Per Nota", to: "/purchases/receipts" },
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
    <nav aria-label={label} className="flex flex-wrap gap-x-6 border-b border-dark-200">
      {shown.map((t) => (
        <Link
          key={t.to}
          to={t.to}
          activeOptions={{ exact: true }}
          aria-current={t.section === active ? "page" : undefined}
          className={pageTab(t.section === active)}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  )
}

export function BillTabs({ active }: { active: Section }) {
  return <PageTabs tabs={BILLS} label="Tampilan Piutang dan Hutang" active={active} />
}

export function PurchaseTabs({ active }: { active: Section }) {
  return <PageTabs tabs={PURCHASES} label="Tampilan Pembelian" active={active} />
}
