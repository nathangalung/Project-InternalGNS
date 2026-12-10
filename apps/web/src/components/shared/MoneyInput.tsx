import type { InputHTMLAttributes } from "react"
import { moneyShown, moneyTyped } from "@/lib/money-input"

type MoneyInputProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "onChange" | "type" | "inputMode"
> & {
  // Plain decimal string, "" for none
  value: string
  onValueChange: (value: string) => void
}

// Shows grouped rupiah, returns plain decimal.
export default function MoneyInput({ value, onValueChange, ...rest }: MoneyInputProps) {
  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      value={moneyShown(value)}
      onChange={(e) => onValueChange(moneyTyped(e.target.value))}
    />
  )
}
