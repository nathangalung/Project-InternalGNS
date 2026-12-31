import {
  keepPreviousData,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import * as invApi from "@/features/invoices/api"
import { ledgerKeys } from "@/features/ledger/api"
import { invalidateMoney } from "@/features/ledger/hooks"
import { completenessIssues } from "@/features/purchaseOrders/PurchaseOrderDetail/helpers"
import { ApiError } from "@/lib/api-client"
import { errorMessage, isVersionConflict } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"
import { uploadWithFreshKey } from "@/lib/storage-upload"
import { toast } from "@/lib/toast"
import { validateAsset } from "@/lib/upload-validation"
import type { InvoiceLineDescriptionInput, UpdateInvoiceRecipientInput } from "@/types/api"
import type { UpdateInvoiceDatesInput } from "./types"

export function useInvoices(params: invApi.ListParams = {}) {
  return useQuery({
    queryKey: queryKeys.invoices.list(params),
    queryFn: () => invApi.list(params),
    placeholderData: keepPreviousData,
  })
}

export function useInvoiceSummary() {
  return useQuery({
    queryKey: queryKeys.invoices.summary(),
    queryFn: () => invApi.summary(),
  })
}

export function useInvoiceItems(id: number | undefined) {
  return useQuery({
    queryKey: id ? queryKeys.invoices.items(id) : queryKeys.invoices.all,
    queryFn: id !== undefined && id > 0 ? () => invApi.listItems(id) : skipToken,
  })
}

export function useInvoiceByQuotation(quotationId: number | undefined) {
  return useQuery({
    queryKey: quotationId ? queryKeys.invoices.byQuotation(quotationId) : queryKeys.invoices.all,
    queryFn:
      quotationId !== undefined && quotationId > 0
        ? () => invApi.getByQuotation(quotationId)
        : skipToken,
  })
}

// One invoice by id.
export function useInvoice(id: number | undefined) {
  return useQuery({
    queryKey: id ? queryKeys.invoices.detail(id) : queryKeys.invoices.all,
    queryFn: id !== undefined && id > 0 ? () => invApi.getById(id) : skipToken,
  })
}

// Refresh every invoice view.
function useInvalidateInvoices() {
  const qc = useQueryClient()
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.invoices.all }),
      qc.invalidateQueries({ queryKey: queryKeys.dashboard.all }),
      qc.invalidateQueries({ queryKey: ledgerKeys.all }),
      qc.invalidateQueries({ queryKey: queryKeys.cashEntries.all }),
    ])
}

// Draft to sent.
export function useSendInvoice() {
  const invalidate = useInvalidateInvoices()
  return useMutation({
    mutationFn: (id: number) => invApi.changeStatus(id, { status: "sent" }),
    onSuccess: async () => {
      await invalidate()
      toast.success("Invoice ditandai Dikirim.")
    },
    onError: (err) => toast.error(errorMessage(err, "Gagal mengubah status invoice.")),
  })
}

// The PO header shows the number.
function useInvalidateInvoiceNumber() {
  const qc = useQueryClient()
  const invalidate = useInvalidateInvoices()
  return () =>
    Promise.all([invalidate(), qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })])
}

// Pengganti is separate, after Ubah PO.
export function useCancelInvoice() {
  const invalidate = useInvalidateInvoices()
  const invalidateNumber = useInvalidateInvoiceNumber()
  return useMutation({
    mutationFn: ({ id, note }: { id: number; note: string }) =>
      invApi.changeStatus(id, { status: "cancelled", note }),
    onSuccess: async () => {
      await invalidateNumber()
      toast.success(
        "Invoice dibatalkan. Perbaiki PO melalui Ubah PO bila perlu, lalu terbitkan invoice pengganti.",
      )
    },
    onError: async (err) => {
      await invalidate()
      toast.error(errorMessage(err, "Gagal membatalkan invoice."))
    },
  })
}

// Pengganti for cancelled invoice.
export function useReplaceInvoice() {
  const qc = useQueryClient()
  const invalidateNumber = useInvalidateInvoiceNumber()
  return useMutation({
    mutationFn: (id: number) => invApi.replace(id),
    onSuccess: async (next) => {
      qc.setQueryData(queryKeys.invoices.byQuotation(next.quotationId), next)
      await invalidateNumber()
      toast.success(`Invoice pengganti ${next.invoiceNo} diterbitkan.`)
    },
    // The page lists the PO gate gaps.
    onError: (err) => {
      if (!completenessIssues(err))
        toast.error(errorMessage(err, "Gagal menerbitkan invoice pengganti."))
    },
  })
}

export function useUpdateInvoiceDates() {
  const invalidate = useInvalidateInvoices()
  return useMutation({
    mutationFn: ({
      id,
      input,
      rowVersion,
    }: {
      id: number
      input: UpdateInvoiceDatesInput
      rowVersion: number
    }) => invApi.updateDates(id, input, rowVersion),
    onSuccess: async () => {
      await invalidate()
      toast.success("Tanggal invoice disimpan.")
    },
    onError: async (err) => {
      // Stale version, page reloads newer row.
      if (isVersionConflict(err)) {
        await invalidate()
        toast.error(
          "Invoice ini baru saja diubah di tempat lain. Periksa tanggalnya lalu simpan lagi.",
        )
        return
      }
      toast.error(errorMessage(err, "Gagal menyimpan tanggal invoice."))
    },
  })
}

export function useUploadInvoiceAttachment() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, file }: { id: number; file: File }) => {
      validateAsset("invoiceAttachment", file)
      const objectKey = await uploadWithFreshKey(
        () => invApi.presignAttachmentUpload(id, file.name),
        file,
      )
      await invApi.updateAttachment(id, objectKey)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.invoices.all }),
    onError: (err) => toast.error(errorMessage(err, "Gagal mengunggah lampiran.")),
  })
}

export function useInvoiceAttachmentDownloadUrl(id: number | undefined, objectKey?: string) {
  return useQuery({
    queryKey: id
      ? [...queryKeys.invoices.detail(id), "attachment-url", objectKey]
      : queryKeys.invoices.all,
    queryFn:
      id !== undefined && id > 0 && objectKey
        ? () => invApi.presignAttachmentDownload(id)
        : skipToken,
    staleTime: 4 * 60 * 1000,
  })
}

// The dialog shows refusals, no toast.
export function useSaveInvoiceDescriptions() {
  const qc = useQueryClient()
  const reload = () => qc.invalidateQueries({ queryKey: queryKeys.invoices.all })
  return useMutation({
    mutationFn: ({
      id,
      lines,
      rowVersion,
    }: {
      id: number
      lines: InvoiceLineDescriptionInput[]
      rowVersion: number
    }) => invApi.updateDescriptions(id, lines, rowVersion),
    onSuccess: reload,
    onError: async (err) => {
      if (err instanceof ApiError && err.status === 409) await reload()
    },
  })
}

// The dialog shows refusals, no toast.
export function useUpdateInvoiceRecipient() {
  const qc = useQueryClient()
  const reload = () => qc.invalidateQueries({ queryKey: queryKeys.invoices.all })
  return useMutation({
    mutationFn: ({
      id,
      input,
      rowVersion,
    }: {
      id: number
      input: UpdateInvoiceRecipientInput
      rowVersion: number
    }) => invApi.updateRecipient(id, input, rowVersion),
    onSuccess: reload,
    onError: async (err) => {
      if (err instanceof ApiError && err.status === 409) await reload()
    },
  })
}

// Sesuaikan Total, may settle the invoice.
export function useUpdateInvoiceRounding() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (args: { id: number; total: string; rowVersion: number }) =>
      invApi.updateRounding(args.id, { total: args.total }, args.rowVersion),
    onSuccess: () => invalidateMoney(qc),
    onError: (err) => (err instanceof ApiError ? invalidateMoney(qc) : undefined),
  })
}
