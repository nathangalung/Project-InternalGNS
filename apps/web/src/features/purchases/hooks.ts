import {
  keepPreviousData,
  type QueryClient,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { ledgerKeys } from "@/features/ledger/api"
import { profitKey } from "@/features/profit/hooks"
import { stockKeys } from "@/features/stock/api"
import { errorMessage, isVersionConflict } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"
import { uploadWithFreshKey } from "@/lib/storage-upload"
import { toast } from "@/lib/toast"
import { validateAsset } from "@/lib/upload-validation"
import type { PurchaseInput, PurchaseRow, PurchaseStatus, PurchaseStatusInput } from "@/types/api"
import * as purchasesApi from "./api"
import { purchaseKeys } from "./api"
import { formFromPurchase, purchaseInput, REFRESHED_PURCHASE } from "./purchaseInput"
import { receivedText } from "./purchaseStatus"

// Reads to reload, even refused.
export function invalidatePurchasing(qc: QueryClient): Promise<void> {
  return Promise.all(
    [
      purchaseKeys.all,
      stockKeys.all,
      profitKey,
      queryKeys.purchaseOrders.all,
      queryKeys.items.all,
      queryKeys.dashboard.all,
      ledgerKeys.all,
    ].map((queryKey) => qc.invalidateQueries({ queryKey })),
  ).then(() => undefined)
}

// Read fresh on open only.
const ONCE = { gcTime: 0, staleTime: Number.POSITIVE_INFINITY, throwOnError: false } as const

export function usePurchases(params: purchasesApi.PurchaseParams) {
  return useQuery({
    queryKey: purchaseKeys.list(params),
    queryFn: () => purchasesApi.list(params),
    placeholderData: keepPreviousData,
  })
}

export function usePurchase(id: number | undefined) {
  return useQuery({
    queryKey: purchaseKeys.detail(id ?? 0),
    queryFn: id ? () => purchasesApi.get(id) : skipToken,
    throwOnError: false,
  })
}

// Riwayat, failure stays in section.
export function usePurchaseHistory(id: number) {
  return useQuery({
    queryKey: purchaseKeys.history(id),
    queryFn: () => purchasesApi.history(id),
    throwOnError: false,
  })
}

// Daftar Pembelian per PO.
export function usePoProgress(params: purchasesApi.PoProgressParams) {
  return useQuery({
    queryKey: purchaseKeys.poProgress(params),
    queryFn: () => purchasesApi.poProgress(params),
    placeholderData: keepPreviousData,
    throwOnError: false,
  })
}

// Berkas Nota address, null skips.
export function useReceiptUrl(id: number, objectKey: string | null) {
  return useQuery({
    queryKey: purchaseKeys.receipt(id, objectKey ?? undefined),
    queryFn: objectKey ? () => purchasesApi.presignReceiptDownload(id) : skipToken,
    throwOnError: false,
  })
}

// Perlu Dibeli rows, null skips.
export function useNeeds(params: purchasesApi.NeedParams | null) {
  return useQuery({
    queryKey: purchaseKeys.needs(params ?? {}),
    queryFn: params ? () => purchasesApi.needs(params) : skipToken,
    placeholderData: keepPreviousData,
    throwOnError: false,
  })
}

// A PO's purchase state.
export function usePoCoverage(poId: number | undefined) {
  return useQuery({
    queryKey: purchaseKeys.byPo(poId ?? 0),
    queryFn: poId ? () => purchasesApi.byPo(poId) : skipToken,
    throwOnError: false,
  })
}

type Versioned = Pick<PurchaseRow, "id" | "rowVersion">

type SaveArgs = { input: PurchaseInput } & ({ id?: undefined } | { id: number; rowVersion: number })

// Failures show in the form.
export function useSavePurchase() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (args: SaveArgs) =>
      args.id === undefined
        ? purchasesApi.create(args.input)
        : purchasesApi.update(args.id, args.input, args.rowVersion),
    onSettled: () => invalidatePurchasing(qc),
  })
}

// Editor start, never replaced.
export function usePurchaseStart(id: number | undefined) {
  return useQuery({
    queryKey: ["purchase-editor", "purchase", id ?? 0],
    queryFn: id ? () => purchasesApi.get(id) : skipToken,
    ...ONCE,
  })
}

export function useNeedsStart(params: purchasesApi.NeedParams | null) {
  return useQuery({
    queryKey: ["purchase-editor", "needs", params ?? {}],
    queryFn: params ? () => purchasesApi.needs(params) : skipToken,
    ...ONCE,
  })
}

export function useChangePurchaseStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: changeStatus,
    onSettled: () => invalidatePurchasing(qc),
  })
}

export function useMoveToStock() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (args: { id: number; lineId: number; qty: string; rowVersion: number }) =>
      purchasesApi.moveToStock(args.id, args.lineId, { qty: args.qty }, args.rowVersion),
    onSettled: () => invalidatePurchasing(qc),
  })
}

// Typed while receiving.
export type PurchaseFieldEdits = { receiptNo?: string; shippingCost?: string }

// Nota and file go first.
async function changeStatus({
  p,
  input,
  file,
  purchaseEdits,
}: {
  p: Versioned
  input: PurchaseStatusInput
  file?: File
  purchaseEdits?: PurchaseFieldEdits
}): Promise<PurchaseRow> {
  if (!file && !purchaseEdits) return purchasesApi.changeStatus(p.id, input, p.rowVersion)
  // A stale page never replaces anything.
  let now = await purchasesApi.get(p.id)
  if (now.rowVersion !== p.rowVersion) throw new Error(REFRESHED_PURCHASE)
  if (purchaseEdits) {
    const changed = purchaseInput({ ...formFromPurchase(now), ...purchaseEdits })
    now = await purchasesApi.update(p.id, changed, now.rowVersion)
  }
  if (!file) return purchasesApi.changeStatus(p.id, input, now.rowVersion)
  await uploadReceipt(p.id, file)
  const fresh = await purchasesApi.get(p.id)
  // Someone else changed it meanwhile.
  if (fresh.rowVersion !== now.rowVersion + 1) throw new Error(REFRESHED_PURCHASE)
  return purchasesApi.changeStatus(p.id, input, fresh.rowVersion)
}

const MOVED: Record<PurchaseStatus, (after: PurchaseRow) => string> = {
  ordered: () => "Status kembali ke Dipesan.",
  shipped: () => "Status menjadi Dikirim.",
  received: receivedText,
  cancelled: () => "Pembelian dibatalkan.",
}

// Moves needing no reason, true when done.
export function usePurchaseMove() {
  const change = useChangePurchaseStatus()
  async function run(
    p: Versioned,
    to: PurchaseStatus,
    file?: File,
    // The nota itself was just saved
    justSaved = false,
    purchaseEdits?: PurchaseFieldEdits,
  ): Promise<boolean> {
    try {
      const after = await change.mutateAsync({ p, input: { to }, file, purchaseEdits })
      toast.success(MOVED[to](after))
      return true
    } catch (err) {
      const why = isVersionConflict(err)
        ? REFRESHED_PURCHASE
        : errorMessage(err, "Gagal mengubah status.")
      toast.error(justSaved ? `Nota tersimpan, tapi belum diterima. ${why}` : why)
      return false
    }
  }
  return { run, isPending: change.isPending }
}

async function uploadReceipt(id: number, file: File): Promise<void> {
  validateAsset("purchaseReceipt", file)
  const key = await uploadWithFreshKey(() => purchasesApi.presignReceiptUpload(id, file.name), file)
  await purchasesApi.attachReceipt(id, key)
}

// Failures toast, the nota stays.
export function useUploadReceipt() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, file }: { id: number; file: File }) => uploadReceipt(id, file),
    // Bill version and tasks change.
    onSettled: () =>
      Promise.all(
        [purchaseKeys.all, ledgerKeys.all, queryKeys.dashboard.all].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      ),
    onError: (err) => toast.error(errorMessage(err, "Gagal mengunggah berkas nota.")),
  })
}
