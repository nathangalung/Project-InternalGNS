export type BadgeTone = { bg: string; color: string }

const tone = (name: string): BadgeTone => ({
  bg: `var(--tone-${name}-bg)`,
  color: `var(--tone-${name})`,
})

// The palette every badge shares.
export const TONE = {
  amber: tone("amber"),
  blue: tone("blue"),
  teal: tone("teal"),
  green: tone("green"),
  orange: tone("orange"),
  red: tone("red"),
  gray: tone("gray"),
  navy: tone("navy"),
}
