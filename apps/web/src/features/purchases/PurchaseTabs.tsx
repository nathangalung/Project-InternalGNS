import { Link } from "@tanstack/react-router"
import { useMe } from "@/features/auth/hooks"
import { useTrailState } from "@/hooks/useNavTrail"
import { canWriteCatalog } from "@/lib/rbac"
import { chip, ui } from "@/lib/ui"

const TABS = [
  { key: "po", label: "Per PO", to: "/purchases" },
  { key: "nota", label: "Per Nota", to: "/purchases/notas" },
] as const

// Heading shared by both tabs.
export default function PurchaseTabs({
  active,
  hint,
}: {
  active: (typeof TABS)[number]["key"]
  hint: string
}) {
  const canWrite = canWriteCatalog(useMe().data?.role)
  const trail = useTrailState()
  return (
    <>
      <div className={ui.pageHeader}>
        <div>
          <h1 className={ui.pageTitle}>Daftar Pembelian</h1>
          <p className="m-0 mt-1 text-sm text-dark-500">{hint}</p>
        </div>
        {canWrite && (
          <div className={ui.pageActions}>
            <Link
              to="/purchase-needs"
              state={trail}
              className={`${ui.btnPrimary} min-w-[180px] whitespace-nowrap no-underline`}
            >
              Tambah Pembelian
            </Link>
          </div>
        )}
      </div>
      <nav aria-label="Tampilan Daftar Pembelian" className="flex gap-2">
        {TABS.map((t) => (
          <Link
            key={t.key}
            to={t.to}
            aria-current={t.key === active ? "page" : undefined}
            className={`${chip(t.key === active)} no-underline`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
    </>
  )
}
