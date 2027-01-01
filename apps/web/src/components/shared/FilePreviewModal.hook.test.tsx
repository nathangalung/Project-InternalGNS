import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useObjectUrlState } from "@/hooks/useObjectUrl"
import { button, mount, settle, unmount } from "@/test/dom"
import FilePreviewModal from "./FilePreviewModal"

vi.mock("@/hooks/useObjectUrl", () => ({ useObjectUrlState: vi.fn() }))

const objectUrl = vi.mocked(useObjectUrlState)
const onDownload = vi.fn()
const onClose = vi.fn()

const found = { data: { downloadUrl: "/storage/object?key=po" }, isError: false }

async function open(
  fileName: string,
  address: { data?: typeof found.data; isError: boolean } = found,
) {
  await mount(
    <FilePreviewModal
      title="Pratinjau Berkas PO"
      fileName={fileName}
      address={address}
      onDownload={onDownload}
      onClose={onClose}
    />,
  )
  await settle()
}

const text = () => document.body.textContent ?? ""

// happy-dom cannot load blob frames.
const BLOB = "about:blank#po"

beforeEach(() => {
  vi.clearAllMocks()
  objectUrl.mockReturnValue({ url: BLOB, failed: false })
})
afterEach(unmount)

describe("FilePreviewModal", () => {
  it("shows a photo of the PO as an image from its blob", async () => {
    await open("lembar.jpg")
    expect(objectUrl).toHaveBeenLastCalledWith("/storage/object?key=po")
    const img = document.querySelector("img")
    expect(img?.getAttribute("src")).toBe(BLOB)
    expect(img?.getAttribute("alt")).toBe("lembar.jpg")
    expect(document.querySelector("iframe")).toBeNull()
  })

  it("frames a PDF from its blob and opens it in a new tab for browsers that cannot", async () => {
    const opened = vi.spyOn(window, "open").mockReturnValue(null)
    await open("lembar.pdf")
    const frame = document.querySelector("iframe")
    expect(frame?.getAttribute("src")).toBe(BLOB)
    expect(frame?.getAttribute("title")).toBe("lembar.pdf")
    button("Buka di Tab Baru").click()
    expect(opened).toHaveBeenCalledWith(BLOB, "_blank", "noopener")
    opened.mockRestore()
  })

  it("offers only the download for a spreadsheet", async () => {
    await open("lembar.xlsx", { isError: false })
    expect(objectUrl).toHaveBeenLastCalledWith(undefined)
    expect(text()).toContain("Pratinjau tidak tersedia untuk berkas ini.")
    expect(document.querySelector("img, iframe")).toBeNull()
    button("Unduh Berkas").click()
    expect(onDownload).toHaveBeenCalledTimes(1)
  })

  it("says it is loading until the blob lands", async () => {
    objectUrl.mockReturnValue({ url: "", failed: false })
    await open("lembar.pdf")
    expect(text()).toContain("Memuat berkas")
    expect(document.querySelector("iframe")).toBeNull()
    expect(button("Buka di Tab Baru").disabled).toBe(true)
  })

  it.each([
    ["the file", found],
    ["its address", { isError: true }],
  ])("says so when %s fails to load and keeps the download", async (_name, address) => {
    objectUrl.mockReturnValue({ url: "", failed: !address.isError })
    await open("lembar.png", address)
    expect(text()).toContain("Gagal memuat berkas.")
    expect(document.querySelector("img")).toBeNull()
    button("Unduh Berkas").click()
    expect(onDownload).toHaveBeenCalledTimes(1)
  })

  it("closes on its close button", async () => {
    await open("lembar.pdf")
    button("Tutup").click()
    expect(onClose).toHaveBeenCalled()
  })
})
