import {
  keepPreviousData,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { invalidateMoney } from "@/features/ledger/hooks"
import { errorMessage } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"
import { toast } from "@/lib/toast"
import type { CashEntryInput } from "@/types/api"
import * as cashApi from "./api"

export function useCashEntries(params: cashApi.CashEntryParams) {
  return useQuery({
    queryKey: queryKeys.cashEntries.list(params),
    queryFn: () => cashApi.list(params),
    placeholderData: keepPreviousData,
  })
}

// Totals of the filtered entries.
export function useCashSummary(params: cashApi.CashEntryParams) {
  return useQuery({
    queryKey: queryKeys.cashEntries.summary(params),
    queryFn: () => cashApi.summary(params),
    placeholderData: keepPreviousData,
  })
}

// Category suggestions, failures stay quiet.
export function useCashCategories() {
  return useQuery({
    queryKey: queryKeys.cashEntries.categories(),
    queryFn: cashApi.categories,
    throwOnError: false,
  })
}

type SaveArgs = { input: CashEntryInput } & (
  | { id?: undefined }
  | { id: number; rowVersion: number }
)

// Adds or edits, failures show in form.
export function useSaveCashEntry() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (args: SaveArgs) =>
      args.id === undefined
        ? cashApi.create(args.input)
        : cashApi.update(args.id, args.input, args.rowVersion),
    // May be stored without answer.
    onSettled: () => invalidateMoney(qc),
  })
}

export function useDeleteCashEntry() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: cashApi.remove,
    onSuccess: () => toast.success("Catatan kas dihapus."),
    onError: (err) => toast.error(errorMessage(err, "Gagal menghapus catatan kas.")),
    onSettled: () => void invalidateMoney(qc),
  })
}

// An entry's Riwayat, heads only.
export function useCashHistory(id: number | undefined) {
  return useQuery({
    queryKey: id ? queryKeys.cashEntries.history(id) : queryKeys.cashEntries.all,
    queryFn: id !== undefined && id > 0 ? () => cashApi.history(id) : skipToken,
    throwOnError: false,
  })
}

// A page of deleted entries.
export function useDeletedCashEntries(params: { limit: number; offset: number }) {
  return useQuery({
    queryKey: queryKeys.cashEntries.deleted(params),
    queryFn: () => cashApi.deleted(params),
    placeholderData: keepPreviousData,
    throwOnError: false,
  })
}
