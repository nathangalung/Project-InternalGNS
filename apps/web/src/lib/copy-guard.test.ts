import { describe, expect, it } from "vitest"

// Copy and number rules.

const files = import.meta.glob<string>(
  [
    "/src/**/*.{ts,tsx}",
    "!/src/**/*.test.{ts,tsx}",
    "!/src/test/**",
    "!/src/types/generated.ts",
    "!/src/routeTree.gen.ts",
  ],
  { query: "?raw", import: "default", eager: true },
)

// Tests and styles too.
const everySource = import.meta.glob<string>(
  [
    "/src/**/*.{ts,tsx,css}",
    "!/src/lib/copy-guard.test.ts",
    "!/src/types/generated.ts",
    "!/src/routeTree.gen.ts",
  ],
  { query: "?raw", import: "default", eager: true },
)

// Code lines, comments blanked.
function codeLines(source: string): string[] {
  let inBlock = false
  return source.split("\n").map((line) => {
    let out = ""
    let rest = line
    while (rest.length > 0) {
      if (inBlock) {
        const end = rest.indexOf("*/")
        if (end < 0) return out
        inBlock = false
        rest = rest.slice(end + 2)
        continue
      }
      const start = rest.indexOf("/*")
      const slash = rest.search(/(^|\s)\/\//)
      if (slash >= 0 && (start < 0 || slash < start)) return out + rest.slice(0, slash)
      if (start < 0) return out + rest
      out += rest.slice(0, start)
      inBlock = true
      rest = rest.slice(start + 2)
    }
    return out
  })
}

// Semicolons that are code.
const codeSemicolon = /;\s*[A-Za-z_$][\w$]*\??:|&[a-z]+;|&#\d+;/g

const offences = Object.entries(files).flatMap(([file, source]) =>
  codeLines(source)
    .map((text, i) => ({ text, at: `${file}:${i + 1}` }))
    .filter(
      ({ text }) =>
        /[—–…→]/.test(text) ||
        (!/\bfor \(/.test(text) && text.replace(codeSemicolon, "").includes(";")),
    )
    .map(({ text, at }) => `${at}: ${text.trim()}`),
)

// Numbers are written as digits.
const numberWord = new RegExp(
  `\\b(?:${[
    "zero|ones?|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty",
    "sixty|seventy|eighty|ninety|hundred|thousand|million|twice|dozen",
    "nol|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh|sebelas|belas|puluh|ratus|ribu",
  ].join("|")})\\b`,
  "i",
)

function numberWords(file: string, source: string): string[] {
  return source
    .split("\n")
    .flatMap((line, i) => (numberWord.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : []))
}

// Sentences opening with a count.
const countOpeners = [
  // A template sentence
  /`\s*\$\{([^{}]+)\} [a-z]+ (?:[^`{}]|\{[^{}]*\})*[.?][\s`]/g,
  // A later template sentence
  /[.!?] \$\{([^{}]+)\} [a-z]/g,
  // A JSX sentence
  /(?<!=)>\s*\{([^{}]+)\}\s+[a-z]+\s(?:[^<>{}]|\{[^{}]*\})*[.?][\s<]/g,
  // A later JSX sentence
  /[.!?]\s+\{([^{}]+)\}\s+[a-z]/g,
  // Typed digits
  /(?:["'`]|>\s*|[a-z]{4}[.!?]\s+)(\d[\d.,]*) [a-z]/g,
]

// Names and words may open.
const opensWithText = /name|["']/i

function countFirst(file: string, source: string): string[] {
  const code = codeLines(source).join("\n")
  return countOpeners.flatMap((opener) =>
    [...code.matchAll(opener)]
      .filter((m) => !opensWithText.test(m[1]))
      .map((m) => `${file}:${code.slice(0, m.index).split("\n").length}: ${m[0].trim()}`),
  )
}

// Dialog titles, headings and table headers.
const titlePatterns = [
  /<(?:Modal|StateMessage|HistoryTimeline|NotFoundState)\b[^>]*?\btitle="([^"]+)"/g,
  /<h[1-3]\b[^>]*>\s*([^<>{}]+?)\s*</g,
  /<th\b[^>]*>\s*([^<>{}]+?)\s*</g,
  /<(?:SortHeader|StatCard)\b[^>]*?\blabel="([^"]+)"/g,
]

const smallWords = /^(?:dan|atau|serta|di|ke|dari|untuk|dengan|yang)$/

// Small words open no title.
function lowercaseTitles(file: string, source: string): string[] {
  return titlePatterns.flatMap((pattern) =>
    [...source.matchAll(pattern)]
      .filter(([, title]) =>
        title
          .split(/\s+/)
          .some((word, i) => /^[a-z]/.test(word) && (i === 0 || !smallWords.test(word))),
      )
      .map(([, title]) => `${file}: ${title}`),
  )
}

describe("copy guard", () => {
  it("reads every source file", () => {
    expect(Object.keys(files).length).toBeGreaterThan(100)
  })

  it("prints no semicolon and no dash", () => {
    expect(offences).toEqual([])
  })

  it("writes every number as digits", () => {
    expect(Object.entries(everySource).flatMap(([f, s]) => numberWords(f, s))).toEqual([])
  })

  it("never opens a sentence with a count", () => {
    expect(Object.entries(files).flatMap(([f, s]) => countFirst(f, s))).toEqual([])
  })

  it("capitalises every title, heading and table header", () => {
    expect(Object.entries(files).flatMap(([f, s]) => lowercaseTitles(f, s))).toEqual([])
  })

  it.each([
    '<Modal title="Hapus produk Ini?">',
    "<h2 className={x}>Daftar barang</h2>",
    "<th>Harga beli</th>",
    '<SortHeader\n  label="Jatuh tempo"',
  ])("catches the title in %s", (source) => {
    expect(lowercaseTitles("planted", source)).toHaveLength(1)
  })

  it.each([
    `\`\${rows.length} produk belum lengkap.\``,
    `\`Tersimpan. \${skipped} foto tidak ditambahkan.\``,
    "<p>\n  {refused.length} invoice belum bisa diekspor.\n</p>",
    "<p>Tersimpan. {left} nota menunggu.</p>",
    '"3 produk belum lengkap."',
  ])("catches %s", (source) => {
    expect(countFirst("planted", source)).toHaveLength(1)
  })

  it.each([
    `\`Ada \${rows.length} produk belum lengkap.\``,
    `\`\${itemName} dikembalikan ke stok.\``,
    "<span>{products.length} produk</span>",
    '"7 Hari Terakhir"',
  ])("lets %s through", (source) => {
    expect(countFirst("planted", source)).toEqual([])
  })
})

// Table cells holding a single date or badge.
it("centres every date and status cell", () => {
  const left = Object.entries(files).flatMap(([file, source]) =>
    [...source.matchAll(/<td\b([^>]*)>\s*(?:<\w*StatusBadge\b|\{formatDate(?:Short)?\()/g)]
      .filter(([, attrs]) => !attrs.includes("Center"))
      .map(([cell]) => `${file}: ${cell}`),
  )
  expect(left).toEqual([])
})

// A cell's first value decides its side.
it("centres counts, units and codes, and starts rupiah at the left", () => {
  const cells = Object.entries(files).flatMap(([file, source]) =>
    [...source.matchAll(/<td\b([^>]*)>\s*\{([^}\n]*)/g)].map(([, attrs, value]) => ({
      at: `${file}: ${value}`,
      value,
      attrs,
    })),
  )
  const money = cells.filter((c) => /^format(?:Rupiah|Rp)\(/.test(c.value))
  const centred = cells.filter((c) =>
    /^(?:formatNumber\(|signedQty\(|impaLabel\(|unitOf\(|marginText\(|\w+\.(?:\w*[cC]ount|unit|unitCode|lineNumber)\b)/.test(
      c.value,
    ),
  )
  expect(money.length).toBeGreaterThan(10)
  expect(centred.length).toBeGreaterThan(10)
  expect(money.filter((c) => !c.attrs.includes("Money")).map((c) => c.at)).toEqual([])
  expect(centred.filter((c) => !c.attrs.includes("Center")).map((c) => c.at)).toEqual([])
})
