import { Link } from "@tanstack/react-router"
import { DashboardTabs } from "@/components/shared/PageTabs"
import { todayInJakarta } from "@/lib/date-range"
import { formatNumber, formatRupiah } from "@/lib/format"
import { ui } from "@/lib/ui"
import { openTasks, TASK_TONE } from "./helpers"
import { useDashboardTasks } from "./hooks"

// Ringkasan, the work waiting now.
export default function Dashboard() {
  const { data, isPending, isError } = useDashboardTasks()
  const tasks = openTasks(data ?? [], todayInJakarta())
  return (
    <div className={ui.pageContent}>
      <div className={ui.pageHeader}>
        <h1 className={ui.pageTitle}>Dashboard Utama</h1>
      </div>
      <DashboardTabs active="dashboard" />
      <section aria-labelledby="tasks-title" className="flex flex-col gap-4">
        <h2 id="tasks-title" className={ui.sectionTitle}>
          Perlu Dikerjakan
        </h2>
        {isPending && <p className="m-0 text-sm text-dark-500">Memuat daftar pekerjaan...</p>}
        {isError && (
          <p
            role="alert"
            className="m-0 rounded-lg border border-error/30 bg-error/10 px-4 py-3 text-sm text-red-800"
          >
            Gagal memuat daftar pekerjaan. Muat ulang halaman untuk mencoba lagi.
          </p>
        )}
        {data && tasks.length === 0 && (
          <p className={`m-0 text-sm text-dark-600 ${ui.panel}`}>
            Tidak ada yang perlu dikerjakan sekarang.
          </p>
        )}
        <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 lg:grid-cols-2">
          {tasks.map((t) => (
            <li
              key={t.key}
              className={`flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border px-5 py-4 ${TASK_TONE[t.tone]}`}
            >
              <span className="min-w-10 text-2xl font-bold">{formatNumber(t.count)}</span>
              <div className="min-w-0 flex-1 basis-48">
                <h3 className="m-0 text-sm font-semibold">{t.label}</h3>
                <p className="m-0 mt-1 text-[13px] text-dark-600 [overflow-wrap:anywhere]">
                  {t.amount ? `Sisa ${formatRupiah(t.amount)}. ` : ""}
                  {t.hint}
                </p>
              </div>
              <Link
                {...t.link}
                aria-label={`Buka ${t.label}`}
                className={`${ui.btnPrimary} no-underline`}
              >
                Buka
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
