import {
  keepPreviousData,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import * as vendorsApi from "@/features/vendors/api"
import { errorMessage } from "@/lib/errors"
import { queryKeys } from "@/lib/query-keys"
import { uploadWithFreshKey } from "@/lib/storage-upload"
import { toast } from "@/lib/toast"
import { validateAsset } from "@/lib/upload-validation"

export function useVendors(params: vendorsApi.VendorListParams = {}) {
  return useQuery({
    queryKey: queryKeys.vendors.list(params),
    queryFn: () => vendorsApi.list(params),
    placeholderData: keepPreviousData,
  })
}

export function useVendor(id: number | undefined) {
  return useQuery({
    queryKey: id ? queryKeys.vendors.detail(id) : queryKeys.vendors.all,
    queryFn: id !== undefined && id > 0 ? () => vendorsApi.get(id) : skipToken,
  })
}

// Errors show in the table, not boundary.
export function useVendorItems(vendorId: number | undefined, page: vendorsApi.VendorItemsPage) {
  return useQuery({
    queryKey: vendorId ? [...queryKeys.vendors.items(vendorId), page] : queryKeys.vendors.all,
    queryFn:
      vendorId !== undefined && vendorId > 0
        ? () => vendorsApi.listItems(vendorId, page)
        : skipToken,
    placeholderData: keepPreviousData,
    throwOnError: false,
  })
}

export function useCreateVendor() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: vendorsApi.create,
    onSuccess: () => qc.invalidateQueries({ queryKey: queryKeys.vendors.all }),
  })
}

// Failures show in the form.
export function useUpdateVendor() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, input }: { id: number; input: vendorsApi.UpdateVendorInput }) =>
      vendorsApi.update(id, input),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: queryKeys.vendors.all })
      qc.invalidateQueries({ queryKey: queryKeys.quotations.all })
      // Lists printing the vendor name.
      qc.invalidateQueries({
        predicate: (q) =>
          (q.queryKey[0] === "items" &&
            (q.queryKey[2] === "vendors" || q.queryKey[2] === "quotations")) ||
          (q.queryKey[0] === "purchase-orders" && q.queryKey[2] === "items"),
      })
    },
  })
}

// Mark stale only, refetch would 404.
export function useDeleteVendor() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => vendorsApi.remove(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.vendors.all, refetchType: "none" })
      void qc.invalidateQueries({
        predicate: (q) => q.queryKey[0] === "items" && q.queryKey[2] === "vendors",
      })
      toast.success("Vendor dihapus permanen.")
    },
  })
}

export function useUploadVendorLogo() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, file }: { id: number; file: File }) => {
      validateAsset("vendorLogo", file)
      const objectKey = await uploadWithFreshKey(
        () => vendorsApi.presignLogoUpload(id, file.name),
        file,
      )
      await vendorsApi.updateLogo(id, objectKey)
    },
    onSuccess: (_, { id }) => {
      // Detail holds the logo key, lists don't.
      qc.invalidateQueries({ queryKey: queryKeys.vendors.detail(id) })
    },
    onError: (err) => toast.error(errorMessage(err, "Gagal mengunggah logo vendor.")),
  })
}

export function useVendorLogoDownloadUrl(id: number | undefined, objectKey?: string) {
  return useQuery({
    queryKey: id ? [...queryKeys.vendors.detail(id), "logo-url", objectKey] : queryKeys.vendors.all,
    queryFn:
      id !== undefined && id > 0 && objectKey
        ? () => vendorsApi.presignLogoDownload(id)
        : skipToken,
    staleTime: 4 * 60 * 1000,
  })
}

// Errors show in the section, not boundary.
export function useVendorRecentQuotations(id: number | undefined) {
  return useQuery({
    queryKey: id ? queryKeys.vendors.quotations(id) : queryKeys.vendors.all,
    queryFn: id !== undefined && id > 0 ? () => vendorsApi.listRecentQuotations(id) : skipToken,
    throwOnError: false,
  })
}
