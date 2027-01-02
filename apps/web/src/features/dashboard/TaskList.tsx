import { Link } from "@tanstack/react-router"
import { todayInJakarta } from "@/lib/date-range"
import { formatNumber, formatRupiah } from "@/lib/format"
import { linkAction, ui } from "@/lib/ui"
import { useDashboardTasks } from "./hooks"
import { openTasks, type TaskArea } from "./tasks"

// Work waiting now, most urgent first.
export default function TaskList({ area }: { area: TaskArea }) {
  const { data, isPending, isError } = useDashboardTasks()
  const tasks = openTasks(data ?? [], area, todayInJakarta())
  return (
    <section aria-labelledby="tasks-title" className="flex flex-col gap-3">
      <h2 id="tasks-title" className={ui.sectionTitle}>
        Perlu Dikerjakan
      </h2>
      {isPending && <p className="m-0 text-sm text-dark-600">Memuat daftar pekerjaan...</p>}
      {isError && (
        <p role="alert" className={ui.alert}>
          Gagal memuat daftar pekerjaan. Muat ulang halaman untuk mencoba lagi.
        </p>
      )}
      {data && tasks.length === 0 && (
        <p className={`m-0 text-sm text-dark-600 ${ui.panel}`}>
          Tidak ada yang perlu dikerjakan sekarang.
        </p>
      )}
      {tasks.length > 0 && (
        <ul className="m-0 list-none divide-y divide-dark-200 rounded-lg border border-dark-200 bg-white p-0">
          {tasks.map((t) => (
            <li
              key={t.key}
              className="grid grid-cols-[3rem_1fr_auto] items-center gap-x-4 px-5 py-3"
            >
              <span
                className={`text-right text-xl font-semibold tabular-nums ${
                  t.late ? "text-red-700" : "text-dark-900"
                }`}
              >
                {formatNumber(t.count)}
              </span>
              <div className="min-w-0">
                <h3 className="m-0 text-sm font-semibold text-dark-900">{t.label}</h3>
                <p className="m-0 mt-0.5 text-[13px] text-dark-600 [overflow-wrap:anywhere]">
                  {t.amount
                    ? `${area === "finance" ? "Sisa" : "Nilai"} ${formatRupiah(t.amount)}. `
                    : ""}
                  {t.hint}
                </p>
              </div>
              <Link {...t.link} aria-label={`Buka ${t.label}`} className={linkAction}>
                Buka
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
