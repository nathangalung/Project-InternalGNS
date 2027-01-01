import { useMe } from "@/features/auth/hooks"
import { canViewFinancial, canViewSales } from "@/lib/rbac"
import { ui } from "@/lib/ui"
import Performance from "./Performance"
import TaskList from "./TaskList"

// Work first, then the figures.
export default function Dashboard() {
  const role = useMe().data?.role
  const financial = canViewFinancial(role)
  const sales = canViewSales(role)
  return (
    <div className={ui.pageContent}>
      <div className={ui.pageHeader}>
        <h1 className={ui.pageTitle}>Dashboard</h1>
      </div>
      <TaskList />
      {(financial || sales) && <Performance financial={financial} sales={sales} />}
    </div>
  )
}
