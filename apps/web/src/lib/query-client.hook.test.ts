import { onlineManager, useMutation, useQuery } from "@tanstack/react-query"
import { act } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { renderQueryHook, until } from "@/test/query"
import { queryClient } from "./query-client"

beforeEach(() => {
  queryClient.clear()
  onlineManager.setOnline(false)
})
afterEach(() => onlineManager.setOnline(true))

const reconnect = () => act(async () => onlineManager.setOnline(true))

it("fails an offline save at once and never sends it later", async () => {
  const save = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"))
  const { result } = renderQueryHook(() => useMutation({ mutationFn: save }), queryClient)
  act(() => result.current.mutate())
  await until(() => expect(result.current.isError).toBe(true))
  save.mockResolvedValue(undefined)
  await reconnect()
  expect(save).toHaveBeenCalledTimes(1)
})

it("fails an offline read and reads again once back", async () => {
  const read = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"))
  const { result } = renderQueryHook(
    () => useQuery({ queryKey: ["probe"], queryFn: read, retry: false, throwOnError: false }),
    queryClient,
  )
  await until(() => expect(result.current.isError).toBe(true))
  read.mockResolvedValue("ada")
  await reconnect()
  await until(() => expect(result.current.data).toBe("ada"))
})
