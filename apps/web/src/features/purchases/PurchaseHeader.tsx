import { Link } from "@tanstack/react-router"
import { PurchaseTabs } from "@/components/shared/PageTabs"
import { useMe } from "@/features/auth/hooks"
import { useTrailState } from "@/hooks/useNavTrail"
import { canWriteCatalog, type Section } from "@/lib/rbac"
import { ui } from "@/lib/ui"

// Head of both purchase lists.
export default function PurchaseHeader({ title, active }: { title: string; active: Section }) {
  const canWrite = canWriteCatalog(useMe().data?.role)
  const trail = useTrailState()
  return (
    <>
      <div className={ui.pageHeader}>
        <h1 className={ui.pageTitle}>{title}</h1>
        {canWrite && (
          <div className={ui.pageActions}>
            <Link
              to="/purchase-needs"
              state={trail}
              className={`${ui.btnPrimary} whitespace-nowrap no-underline`}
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
