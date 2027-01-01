import { linkOptions } from "@tanstack/react-router"
import type { DashboardTask } from "@/types/api"
import { dueSoonSearch } from "./cardSearch"

// What each API task opens.
const taskViews = (today: string) => ({
  receivables_late: {
    label: "Invoice Terlambat Dibayar",
    hint: "Hubungi klien, lalu catat pembayarannya.",
    late: true,
    link: linkOptions({ to: "/receivables", search: { late: 1 } }),
  },
  payables_late: {
    label: "Hutang Vendor Lewat Jatuh Tempo",
    hint: "Bayar vendor, lalu catat pembayarannya.",
    late: true,
    link: linkOptions({ to: "/payables", search: { late: 1 } }),
  },
  invoices_due_soon: {
    label: "Invoice Segera Jatuh Tempo",
    hint: "Jatuh tempo dalam 7 hari ke depan.",
    late: false,
    link: linkOptions({ to: "/invoices", search: dueSoonSearch(today) }),
  },
  invoices_awaiting_replacement: {
    label: "Invoice Menunggu Pengganti",
    hint: "Invoice lama sudah dibatalkan. Terbitkan penggantinya.",
    late: false,
    link: linkOptions({ to: "/invoices", search: { awaiting: 1 } }),
  },
  purchases_late: {
    label: "Pembelian Terlambat Tiba",
    hint: "Lewat dari perkiraan tiba. Tanyakan ke vendor.",
    late: true,
    link: linkOptions({ to: "/purchases/receipts", search: { status: "late" } }),
  },
  lines_to_order: {
    label: "Barang PO Belum Dipesan",
    hint: "Buat pembeliannya ke vendor.",
    late: false,
    link: linkOptions({ to: "/purchase-needs" }),
  },
  purchases_without_receipt: {
    label: "Pembelian Belum Ada Berkas Nota",
    hint: "Unggah nota dari vendor.",
    late: false,
    link: linkOptions({ to: "/purchases/receipts", search: { nofile: 1 } }),
  },
})

// Tasks with work, server order.
export function openTasks(tasks: DashboardTask[], today: string) {
  const views = new Map(Object.entries(taskViews(today)))
  return tasks.flatMap((t) => {
    const view = views.get(t.key)
    return view && t.count > 0 ? [{ ...t, ...view }] : []
  })
}
