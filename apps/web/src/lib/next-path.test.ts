import { expect, it } from "vitest"
import { nextPath } from "./next-path"

it.each([
  ["/quotations?status=sent", "/quotations?status=sent"],
  ["/", undefined],
  ["//jahat.example", undefined],
  ["/\\jahat.example", undefined],
  ["/\t/jahat.example", undefined],
  ["https://jahat.example", undefined],
  ["/login?next=/a", undefined],
  [7, undefined],
])("%j -> %j", (raw, want) => {
  expect(nextPath(raw)).toBe(want)
})
