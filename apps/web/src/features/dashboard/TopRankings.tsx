import { useNavigate, useSearch } from "@tanstack/react-router"
import { useMe } from "@/features/auth/hooks"
import { pill, ui } from "@/lib/ui"
import type { DashboardRankingSubject } from "@/types/api"
import FiguresHeader from "./FiguresHeader"
import { useDashboardRange, useDashboardRankings } from "./hooks"
import { type Measure, measuresFor, validateRankingSearch } from "./list-search"
import TopList from "./TopList"
import { measureOf, rankingRows, shareText } from "./topRows"

const MEASURE_LABEL: Record<Measure, string> = {
  value: "Nilai",
  profit: "Laba Estimasi",
  po: "Jumlah PO",
  quotation: "Jumlah Quotation",
}

const CAPTION: Record<Measure, string> = {
  value: "Nilai penjualan dari PO, sebelum PPN.",
  profit: "Penjualan dari PO dikurangi harga beli.",
  po: "Jumlah PO yang tidak dibatalkan.",
  quotation: "Jumlah quotation yang sampai ke klien.",
}

const SUBJECTS: {
  subject: DashboardRankingSubject
  title: string
  kind: "client" | "vendor" | "product"
}[] = [
  { subject: "client", title: "Klien Teratas", kind: "client" },
  { subject: "goods", title: "Barang Teratas", kind: "product" },
  { subject: "vendor", title: "Vendor Teratas", kind: "vendor" },
  { subject: "service", title: "Jasa dan Pengiriman Teratas", kind: "product" },
]

// Who and what carries the sales.
export default function TopRankings() {
  const navigate = useNavigate()
  const days = useDashboardRange()
  const { period, before } = days
  const measures = measuresFor(useMe().data?.role)
  const picked = validateRankingSearch(useSearch({ strict: false })).sort
  const measure = picked && measures.includes(picked) ? picked : measures[0]
  const lists = [
    useDashboardRankings("client", measureOf("client", measure), period, before),
    useDashboardRankings("goods", measureOf("goods", measure), period, before),
    useDashboardRankings("vendor", measureOf("vendor", measure), period, before),
    useDashboardRankings("service", measureOf("service", measure), period, before),
  ]
  const loaded = lists.every((l) => l.data)
  const empty = loaded && lists.every((l) => l.data?.length === 0)
  const pick = (m: Measure) =>
    void navigate({
      to: ".",
      search: (old: object) => ({ ...old, sort: m === measures[0] ? undefined : m }),
      replace: true,
      resetScroll: false,
    })
  return (
    <div className={ui.pageContent}>
      <div className={ui.pageHeader}>
        <h1 className={ui.pageTitle}>Peringkat Teratas</h1>
      </div>
      <section aria-labelledby="figures-title" className="flex flex-col gap-4">
        <FiguresHeader
          title="Top 5 dalam Periode Ini"
          days={days}
          failed={lists.some((l) => l.isError)}
        />
        <fieldset aria-label="Urutkan menurut" className="m-0 flex flex-wrap gap-2 border-0 p-0">
          {measures.map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={m === measure}
              className={pill(m === measure)}
              onClick={() => pick(m)}
            >
              {MEASURE_LABEL[m]}
            </button>
          ))}
        </fieldset>
        {empty && (
          <p className={`m-0 text-sm text-dark-600 ${ui.panel}`}>
            Belum ada penjualan di rentang tanggal ini. Pilih tanggal mulai yang lebih awal.
          </p>
        )}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:[&>:last-child:nth-child(odd)]:col-span-2">
          {SUBJECTS.map(({ subject, title, kind }, i) => {
            const own = measureOf(subject, measure)
            const rows = lists[i].data ?? []
            return (
              <TopList
                key={subject}
                title={title}
                kind={kind}
                caption={
                  subject === "vendor" && own === "value"
                    ? "Nilai pembelian untuk PO, menurut harga beli."
                    : CAPTION[own]
                }
                rows={rankingRows(rows, own)}
                footer={shareText(rows, own)}
              />
            )
          })}
        </div>
      </section>
    </div>
  )
}
