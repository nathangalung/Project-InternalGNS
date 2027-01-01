import LoadError from "@/components/shared/LoadError"
import { ui } from "@/lib/ui"
import { beforeOpening } from "./accountForm"
import { errorProps } from "./Field"
import { useAccounts } from "./hooks"

// Active accounts, plus the stored account.
export default function AccountSelect({
  id,
  value,
  date,
  error,
  onChange,
}: {
  id: string
  // Null is the first account
  value: number | null
  // The entry's day
  date: string
  error?: string
  onChange: (id: number) => void
}) {
  const { data, isError, isFetching, refetch } = useAccounts()
  if (isError) {
    return (
      <LoadError
        message="Gagal memuat rekening."
        onRetry={() => void refetch()}
        retrying={isFetching}
      />
    )
  }
  const shown = (data ?? []).filter((a) => a.isActive || a.id === value)
  const picked = shown.find((a) => a.id === value) ?? shown[0]
  const warning = beforeOpening(picked, date)
  return (
    <>
      <select
        {...errorProps(id, error)}
        className={`${ui.fieldInput} font-sans`}
        value={picked?.id ?? ""}
        onChange={(e) => onChange(Number(e.target.value))}
      >
        {shown.map((a) => (
          <option key={a.id} value={a.id}>
            {a.accountNo ? `${a.name} (${a.accountNo})` : a.name}
          </option>
        ))}
      </select>
      {warning && (
        <p role="status" className="m-0 text-[13px] text-accent-900">
          {warning}
        </p>
      )}
    </>
  )
}
