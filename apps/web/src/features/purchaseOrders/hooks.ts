import {
  keepPreviousData,
  type QueryClient,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { useState } from "react"
import { useMe } from "@/features/auth/hooks"
import * as invoicesApi from "@/features/invoices/api"
import { profitKey } from "@/features/profit/hooks"
import * as poApi from "@/features/purchaseOrders/api"
import { purchaseKeys } from "@/features/purchases/api"
import { invalidatePurchasing } from "@/features/purchases/hooks"
import { errorMessage, isVersionConflict } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"
import { roleCanAccess } from "@/lib/rbac"
import { uploadWithFreshKey } from "@/lib/storage-upload"
import { toast } from "@/lib/toast"
import { validateAsset } from "@/lib/upload-validation"
import type {
  PoBackendStatus,
  PoCancelDeliveredInput,
  PoClientInput,
  PoDeliveryNoteLineInput,
  PoUpdateItemsInput,
  StockTakeInput,
} from "@/types/api"
import { detailsChanged } from "./adapters"
import { deliveryNoteFileName } from "./PurchaseOrderDetail/deliveryNote"
import { type PoDetailsErrors, poDetailsErrors } from "./PurchaseOrderDetail/poEditRules"
import { completenessIssues, isPoLockRefusal, poErrorMessage } from "./PurchaseOrderDetail/poErrors"
import { isInvoiceFiled } from "./PurchaseOrderDetail/poStatus"
import type { PoRow } from "./types"

// Under purchaseOrders.all, invalidated together.
const historyKey = (id: number) => [...queryKeys.purchaseOrders.all, "history", id] as const

// Toast, and reload a moved-on PO.
function reportPoError(qc: QueryClient, err: unknown, fallback: string) {
  if (isVersionConflict(err) || isPoLockRefusal(err)) {
    qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
  }
  toast.error(poErrorMessage(err, fallback))
}

export function usePurchaseOrders(params: poApi.ListParams = {}) {
  return useQuery({
    queryKey: queryKeys.purchaseOrders.list(params),
    queryFn: () => poApi.list(params),
    placeholderData: keepPreviousData,
  })
}

export function usePoItems(id: number | undefined) {
  return useQuery({
    queryKey: id ? queryKeys.purchaseOrders.items(id) : queryKeys.purchaseOrders.all,
    queryFn: id !== undefined && id > 0 ? () => poApi.listItems(id) : skipToken,
  })
}

// Next-move blockers, when asked
export function usePoReadiness(id: number, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.purchaseOrders.readiness(id),
    queryFn: enabled ? () => poApi.readiness(id) : skipToken,
    throwOnError: false,
  })
}

export function usePurchaseOrderByQuotation(quotationId: number | undefined) {
  return useQuery({
    queryKey: quotationId
      ? queryKeys.purchaseOrders.byQuotation(quotationId)
      : queryKeys.purchaseOrders.all,
    queryFn:
      quotationId !== undefined && quotationId > 0
        ? () => poApi.getByQuotation(quotationId)
        : skipToken,
  })
}

// Keyed by object, so replacements refetch.
export function usePoFileUrl(id: number | undefined, objectKey: string | undefined) {
  return useQuery({
    queryKey: id
      ? [...queryKeys.purchaseOrders.detail(id), "file-url", objectKey]
      : queryKeys.purchaseOrders.all,
    queryFn: id !== undefined && id > 0 && objectKey ? () => poApi.presignDownload(id) : skipToken,
    throwOnError: false,
  })
}

export function usePoHistory(id: number | undefined) {
  return useQuery({
    queryKey: id ? historyKey(id) : queryKeys.purchaseOrders.all,
    queryFn: id !== undefined && id > 0 ? () => poApi.listHistory(id) : skipToken,
  })
}

// Filed invoice freezes number and date.
export function useInvoiceFiled(quotationId: number | undefined, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.invoices.byQuotation(quotationId ?? 0),
    queryFn:
      enabled && quotationId !== undefined
        ? () => invoicesApi.getByQuotation(quotationId)
        : skipToken,
    select: (inv) => isInvoiceFiled(inv?.status),
    throwOnError: false, // Hint only, the server enforces the lock
  })
}

// Completeness 422 opens a modal, not toast.
export function useChangePoStatus() {
  const qc = useQueryClient()
  const reload = () => {
    qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
    qc.invalidateQueries({ queryKey: queryKeys.invoices.all })
    qc.invalidateQueries({ queryKey: queryKeys.dashboard.all })
    qc.invalidateQueries({ queryKey: queryKeys.clients.all })
    qc.invalidateQueries({ queryKey: queryKeys.vendors.all })
    // Both read the PO status.
    qc.invalidateQueries({ queryKey: purchaseKeys.all })
    qc.invalidateQueries({ queryKey: profitKey })
  }
  return useMutation({
    mutationFn: ({ id, status, note }: { id: number; status: PoBackendStatus; note?: string }) =>
      poApi.changeStatus(id, status, note),
    onSuccess: reload,
    onError: (err) => {
      if (completenessIssues(err)) return
      reload()
      toast.error(errorMessage(err, "Gagal mengubah status PO."))
    },
  })
}

// Berita acara goes up first.
export function useCancelDeliveredPo() {
  const qc = useQueryClient()
  // The PO, its goods and its money.
  const reload = () =>
    Promise.all([
      invalidatePurchasing(qc),
      qc.invalidateQueries({ queryKey: queryKeys.invoices.all }),
      qc.invalidateQueries({ queryKey: queryKeys.clients.all }),
    ])
  return useMutation({
    mutationFn: async (args: {
      id: number
      rowVersion: number
      file: File
      input: Omit<PoCancelDeliveredInput, "documentKey">
    }) => {
      const documentKey = await uploadWithFreshKey(
        () => poApi.presignCancelUpload(args.id, args.file.name),
        args.file,
      )
      await poApi.cancelDelivered(args.id, { ...args.input, documentKey }, args.rowVersion)
    },
    onSuccess: reload,
    onError: (err) => (isVersionConflict(err) ? reload() : undefined),
  })
}

// Stale version refetches the PO.
export function useUpdatePoDetails() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      poNumber,
      poDate,
      rowVersion,
    }: {
      id: number
      poNumber: string
      poDate: string
      rowVersion: number
    }) => poApi.updateDetails(id, { poNumber, poDate }, rowVersion),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
      qc.invalidateQueries({ queryKey: queryKeys.invoices.all })
      // These show number or date.
      qc.invalidateQueries({ queryKey: queryKeys.dashboard.all })
      qc.invalidateQueries({ queryKey: purchaseKeys.all })
      qc.invalidateQueries({ queryKey: profitKey })
    },
    onError: (err) => {
      if (poDetailsErrors(err)) return
      reportPoError(qc, err, "Gagal memperbarui detail PO.")
    },
  })
}

export function useRemovePoFile() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => poApi.removeFile(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
      qc.invalidateQueries({ queryKey: queryKeys.dashboard.all })
    },
    onError: (err) => reportPoError(qc, err, "Gagal menghapus berkas PO."),
  })
}

// Full presigned upload flow.
export function useUploadPoFile() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, file }: { id: number; file: File }) => {
      validateAsset("poDoc", file)
      const objectKey = await uploadWithFreshKey(() => poApi.presignUpload(id, file.name), file)
      await poApi.updateFile(id, { fileName: file.name, fileSize: file.size, objectKey })
    },
    // Attaching moves PENDING to UPLOADED.
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
      qc.invalidateQueries({ queryKey: queryKeys.dashboard.all })
    },
    onError: (err) => reportPoError(qc, err, "Gagal mengunggah berkas PO."),
  })
}

// Ganti Klien, the dialog shows refusals.
export function useChangePoClient() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      input,
      rowVersion,
    }: {
      id: number
      input: PoClientInput
      rowVersion: number
    }) => poApi.changeClient(id, input, rowVersion),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
      qc.invalidateQueries({ queryKey: queryKeys.clients.all })
    },
    onError: (err) => {
      if (isVersionConflict(err) || isPoLockRefusal(err)) {
        qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
      }
    },
  })
}

// Number is issued before the save dialog.
export function useDeliveryNoteDownload() {
  const qc = useQueryClient()
  return async (po: { id: number; deliveryNoteNumber?: string }) => {
    try {
      const number =
        po.deliveryNoteNumber?.trim() || (await poApi.deliveryNoteNumber(po.id)).deliveryNoteNumber
      await poApi.downloadDeliveryNote(po.id, deliveryNoteFileName(number))
    } finally {
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
    }
  }
}

// Surat Jalan row notes, dialog shows refusals.
export function useSaveDeliveryNote() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      notes,
      rowVersion,
    }: {
      id: number
      notes: PoDeliveryNoteLineInput[]
      rowVersion: number
    }) => poApi.updateDeliveryNote(id, { notes }, rowVersion),
    // Page reads the PO by quotation.
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
    },
    onError: (err) => {
      if (isVersionConflict(err) || isPoLockRefusal(err)) {
        qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
      }
    },
  })
}

// Line edits also touch client, vendor, product.
export function useUpdatePoItems() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      input,
      rowVersion,
    }: {
      id: number
      input: PoUpdateItemsInput
      rowVersion: number
    }) => poApi.updateItems(id, input, rowVersion),
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.detail(id) })
      qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.items(id) })
      qc.invalidateQueries({ queryKey: queryKeys.dashboard.all })
      qc.invalidateQueries({ queryKey: queryKeys.clients.all })
      qc.invalidateQueries({ queryKey: queryKeys.vendors.all })
      qc.invalidateQueries({ queryKey: queryKeys.items.all })
      // Line ids and costs change.
      qc.invalidateQueries({ queryKey: purchaseKeys.all })
      qc.invalidateQueries({ queryKey: profitKey })
    },
    onError: (err) => {
      // The editor's banner says it.
      if (isVersionConflict(err)) {
        qc.invalidateQueries({ queryKey: queryKeys.purchaseOrders.all })
        return
      }
      reportPoError(qc, err, "Gagal memperbarui item PO.")
    },
  })
}

// rowVersion as the dialog opened.
export type PoDetails = { poNumber: string; poDate: string; rowVersion: number }

// Saved closes, else the details refusal.
export type PoSaveResult = { saved: boolean; errors: PoDetailsErrors | null }

// Details write first, attaching bumps row_version.
export function usePoUpload(row: PoRow | undefined) {
  const { data: me } = useMe()
  const uploadFile = useUploadPoFile()
  const updateDetails = useUpdatePoDetails()
  const [refusedId, setRefusedId] = useState<number | null>(null)
  const filed = useInvoiceFiled(
    row?.quotationId,
    row?.status === "DELIVERED" && roleCanAccess(me?.role, "invoices"),
  )
  // A cancelled PO keeps its number.
  const detailsLocked =
    row?.status === "CANCELLED" ||
    filed.data === true ||
    (row !== undefined && refusedId === row.id)

  async function save(file: File | null, details: PoDetails): Promise<PoSaveResult> {
    if (!row) return { saved: false, errors: null }
    let step: "details" | "file" = "details"
    try {
      if (detailsChanged(row, details)) {
        await updateDetails.mutateAsync({ id: row.id, ...details })
      }
      step = "file"
      if (file) await uploadFile.mutateAsync({ id: row.id, file })
      return { saved: true, errors: null }
    } catch (err) {
      if (step === "file") return { saved: false, errors: null }
      if (isPoLockRefusal(err)) setRefusedId(row.id)
      return { saved: false, errors: poDetailsErrors(err) }
    }
  }

  return {
    save,
    isPending: uploadFile.isPending || updateDetails.isPending,
    detailsLocked,
    // Invoice lookup still in flight
    checking: filed.isLoading,
  }
}

// Returns taken qty to stock.
export function useReturnToStock() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: StockTakeInput) => poApi.returnToStock(input),
    onSettled: () => invalidatePurchasing(qc),
  })
}
