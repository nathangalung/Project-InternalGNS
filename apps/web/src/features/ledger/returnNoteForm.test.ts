import { describe, expect, it } from "vitest"
import { returnNoteErrors, returnNoteForm, returnNoteInput } from "./returnNoteForm"

const returned = {
  poId: 1,
  returnedOn: "2026-12-20",
  refundAmount: "222000.00",
  suggestedPpn: "22000",
}

describe("return note form", () => {
  it("starts at the PPN of the returned goods, or what was noted", () => {
    expect(returnNoteForm(returned)).toEqual({ ppnAmount: "22000", noteNo: "", noteDate: "" })
    expect(returnNoteForm({ ...returned, suggestedPpn: "0" }).ppnAmount).toBe("")
    expect(
      returnNoteForm({
        ...returned,
        noteNo: "NR-1",
        noteDate: "2026-12-21",
        ppnAmount: "20000.00",
      }),
    ).toEqual({ ppnAmount: "20000", noteNo: "NR-1", noteDate: "2026-12-21" })
  })

  it.each([
    [{ ppnAmount: "", noteNo: " ", noteDate: "" }, {}],
    [{ ppnAmount: "1", noteNo: "NR-1", noteDate: "2026-12-01" }, {}],
    [{ ppnAmount: "1", noteNo: "NR-1", noteDate: "2026-12-31" }, {}],
    [
      { ppnAmount: "1", noteNo: "NR-1", noteDate: "" },
      { noteNo: "Isi nomor dan tanggal nota retur, atau kosongkan keduanya." },
    ],
    [
      { ppnAmount: "1", noteNo: "", noteDate: "2026-12-20" },
      { noteNo: "Isi nomor dan tanggal nota retur, atau kosongkan keduanya." },
    ],
    [
      { ppnAmount: "1", noteNo: "NR-1", noteDate: "2027-01-01" },
      { noteDate: "Tanggal nota retur tidak boleh setelah hari ini." },
    ],
    [
      { ppnAmount: "1", noteNo: "NR-1", noteDate: "2026-11-30" },
      { noteDate: "Tanggal nota retur tidak boleh sebelum tanggal faktur pajaknya." },
    ],
    [
      { ppnAmount: "0", noteNo: "NR-1", noteDate: "2026-12-20" },
      { ppnAmount: "Isi PPN sesuai nota returnya." },
    ],
  ])("checks %o", (form, want) => {
    expect(returnNoteErrors(form, "2026-12-31", "2026-12-01")).toEqual(want)
  })

  it("sends blanks as no note", () => {
    expect(returnNoteInput({ ppnAmount: "", noteNo: " ", noteDate: "" })).toEqual({
      ppnAmount: "0",
      noteNo: undefined,
      noteDate: undefined,
    })
    expect(returnNoteInput({ ppnAmount: "5", noteNo: " NR-1 ", noteDate: "2026-12-20" })).toEqual({
      ppnAmount: "5",
      noteNo: "NR-1",
      noteDate: "2026-12-20",
    })
  })
})
