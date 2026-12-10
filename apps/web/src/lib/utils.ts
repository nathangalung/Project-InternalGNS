import { type ClassValue, clsx } from "clsx"
import { cnMerge, createTV, type TWMergeConfig } from "tailwind-variants/config"

// Register custom sizes so merge keeps them.
const twMergeConfig = {
  extend: {
    theme: { text: ["caption", "overline"] },
    classGroups: { "font-family": [{ font: ["[Inter,sans-serif]"] }] },
  },
} satisfies TWMergeConfig

const mergeOptions = { twMerge: true, twMergeConfig }

// Conditional classes, conflicts resolved.
export function cn(...inputs: ClassValue[]): string {
  return cnMerge(clsx(inputs))(mergeOptions) ?? ""
}

// Wrappers merge className strings with cn().
export type WithClassName<P> = Omit<P, "className"> & { className?: string }

// Recipe factory, same merge rules.
export const tv = createTV(mergeOptions)
