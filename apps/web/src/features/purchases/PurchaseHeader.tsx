import { Link } from "@tanstack/react-router"
import { PurchaseTabs } from "@/components/shared/PageTabs"
import { useMe } from "@/features/auth/hooks"
import { useTrailState } from "@/hooks/useNavTrail"
import { canWriteCatalog, type Section } from "@/lib/rbac"
import { ui } from "@/lib/ui"

// Head of both purchase lists.
export default function PurchaseHeader({
  title,
  hint,
  active,
}: {
  title: string
  hint: string
  active: Section
}) {
  const canWrite = canWriteCatalog(useMe().data?.role)
  const trail = useTrailState()
  return (
    <>
      <div className={ui.pageHeader}>
        <div>
          <h1 className={ui.pageTitle}>{title}</h1>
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
      <PurchaseTabs active={active} />
    </>
  )
}
