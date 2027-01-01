import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react"
import { niceTicks } from "@/lib/chart"

// Drawn at its real width, so text stays 13px.
const WIDE = 1000
const H = 300
// Least room per month label.
const LABEL_ROOM = 36
const PAD = { top: 24, right: 32, bottom: 40, left: 70 }

const LINE_COLOR = "var(--color-primary-700)"
const DASHED_COLOR = "var(--color-dark-500)"

type TrendChartProps = {
  series: Record<string, number[]>
  activeKey: string
  comparisonKey?: string
  labels: string[]
  formatValue?: (v: number) => string
  formatAxisTick?: (v: number) => string
  // Smallest axis step, rupiah larger.
  minStep?: number
}

export default function TrendChart({
  series,
  activeKey,
  comparisonKey,
  labels,
  formatValue = (v) => v.toLocaleString("id-ID"),
  formatAxisTick,
  minStep = 1,
}: TrendChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const [focusIdx, setFocusIdx] = useState<number | null>(null)
  const [rovingIdx, setRovingIdx] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const pointRefs = useRef<(SVGGElement | null)[]>([])
  const hintId = useId()
  const wrapRef = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(WIDE)

  // Tracks the rendered width.
  useEffect(() => {
    const el = wrapRef.current
    if (!el || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width)
      if (w > 0) setW(w)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const activeData = series[activeKey] ?? []
  const comparisonData = comparisonKey ? (series[comparisonKey] ?? []) : []

  const yTicks = useMemo(
    () => niceTicks([...activeData, ...comparisonData], minStep),
    [activeData, comparisonData, minStep],
  )
  const minVal = yTicks[0]
  const maxVal = yTicks[yTicks.length - 1]

  const cW = W - PAD.left - PAD.right
  const cH = H - PAD.top - PAD.bottom
  const gx = (i: number) => PAD.left + (i / (labels.length - 1)) * cW
  // Narrow charts skip months, latest kept.
  const labelEvery = Math.max(1, Math.ceil(LABEL_ROOM / (cW / Math.max(labels.length - 1, 1))))
  const gy = (v: number) => PAD.top + cH - ((v - minVal) / (maxVal - minVal)) * cH
  const makePath = (data: number[]) =>
    data.map((v, i) => `${i === 0 ? "M" : "L"} ${gx(i).toFixed(1)} ${gy(v).toFixed(1)}`).join(" ")

  // Pointer beats focus, Escape hides tooltip.
  const shownIdx = hoverIdx ?? (dismissed ? null : focusIdx)
  const tabIdx = Math.min(rovingIdx, Math.max(activeData.length - 1, 0))
  const comparisonAt = (i: number) =>
    comparisonKey && comparisonData[i] !== undefined ? formatValue(comparisonData[i]) : undefined
  const pointLabel = (i: number) => {
    const comparison = comparisonAt(i)
    return `${labels[i]}, ${activeKey}: ${formatValue(activeData[i])}${
      comparison !== undefined ? `, ${comparisonKey}: ${comparison}` : ""
    }`
  }

  // Roving focus across points.
  function handlePointKey(e: ReactKeyboardEvent<SVGGElement>, i: number) {
    const last = activeData.length - 1
    const next: Record<string, number> = {
      ArrowRight: Math.min(i + 1, last),
      ArrowDown: Math.min(i + 1, last),
      ArrowLeft: Math.max(i - 1, 0),
      ArrowUp: Math.max(i - 1, 0),
      Home: 0,
      End: last,
    }
    if (e.key === "Escape") {
      if (shownIdx === null) return
      e.preventDefault()
      e.stopPropagation()
      setDismissed(true)
      setHoverIdx(null)
      return
    }
    const target = next[e.key]
    if (target === undefined) return
    e.preventDefault()
    setRovingIdx(target)
    setDismissed(false)
    pointRefs.current[target]?.focus()
  }

  // Hovered month from pointer.
  function handleMouseMove(e: ReactMouseEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    const x = ((e.clientX - box.left) / box.width) * W
    const fraction = (x - PAD.left) / cW
    if (fraction < 0 || fraction > 1) {
      setHoverIdx(null)
      return
    }
    const idx = Math.round(fraction * (labels.length - 1))
    setHoverIdx(Math.max(0, Math.min(labels.length - 1, idx)))
  }

  const chartLabel = `Grafik ${activeKey}${comparisonKey ? ` dibanding ${comparisonKey}` : ""} per periode`

  // Keeps sr-only table inside main's scroll.
  return (
    <div ref={wrapRef} className="relative">
      {/* biome-ignore lint/a11y/useSemanticElements: an SVG cannot be a fieldset */}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full"
        role="group"
        aria-label={chartLabel}
        aria-describedby={hintId}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <desc id={hintId}>
          Tekan panah kiri atau kanan untuk berpindah periode, Home atau End untuk periode pertama
          atau terakhir. Data lengkap ada di tabel setelah grafik.
        </desc>
        {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: nothing in this group takes focus */}
        <g aria-hidden="true">
          {yTicks.map((tick, i) => (
            <g key={i}>
              <line
                x1={PAD.left}
                y1={gy(tick)}
                x2={W - PAD.right}
                y2={gy(tick)}
                stroke={
                  tick === 0 && minVal < 0 ? "var(--color-dark-400)" : "var(--color-dark-200)"
                }
                strokeWidth="1"
              />
              <text
                x={PAD.left - 8}
                y={gy(tick) + 4}
                textAnchor="end"
                fontSize="13"
                fontWeight="500"
                fill="var(--color-dark-600)"
              >
                {formatAxisTick ? formatAxisTick(tick) : Math.round(tick).toLocaleString("id-ID")}
              </text>
            </g>
          ))}

          {labels.map((m, i) =>
            (labels.length - 1 - i) % labelEvery !== 0 ? null : (
              <text
                key={m}
                x={gx(i)}
                y={H - 12}
                textAnchor="middle"
                fontSize="13"
                fontWeight="500"
                fill="var(--color-dark-600)"
              >
                {m}
              </text>
            ),
          )}

          {comparisonData.length > 0 && (
            <path
              d={makePath(comparisonData)}
              fill="none"
              stroke={DASHED_COLOR}
              strokeWidth="2"
              strokeDasharray="6 5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          <path
            d={makePath(activeData)}
            fill="none"
            stroke={LINE_COLOR}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        {activeData.map((v, i) => (
          // biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: focusable point reads as image
          <g
            key={i}
            ref={(el) => {
              pointRefs.current[i] = el
            }}
            role="img"
            aria-label={pointLabel(i)}
            tabIndex={i === tabIdx ? 0 : -1}
            className="group outline-none"
            pointerEvents="none"
            onFocus={() => {
              setFocusIdx(i)
              setRovingIdx(i)
              setDismissed(false)
            }}
            onBlur={() => setFocusIdx(null)}
            onKeyDown={(e) => handlePointKey(e, i)}
          >
            <circle
              cx={gx(i)}
              cy={gy(v)}
              r={11}
              fill="none"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
              className="stroke-primary-600 opacity-0 group-focus-visible:opacity-100"
            />
            <circle cx={gx(i)} cy={gy(v)} r={3} fill={LINE_COLOR} />
          </g>
        ))}

        <rect x={PAD.left} y={PAD.top} width={cW} height={cH} fill="transparent" />

        {shownIdx !== null && activeData[shownIdx] !== undefined && (
          <Tooltip
            monthLabel={labels[shownIdx]}
            activeLabel={activeKey}
            activeValue={formatValue(activeData[shownIdx])}
            comparisonLabel={comparisonKey}
            comparisonValue={comparisonAt(shownIdx)}
            x={gx(shownIdx)}
            y={gy(activeData[shownIdx])}
            w={W}
          />
        )}
      </svg>
      {activeData.length > 0 && (
        // Tables ignore sr-only sizing, wrap it.
        <div className="sr-only">
          <table>
            <caption>Data {chartLabel}</caption>
            <thead>
              <tr>
                <th scope="col">Periode</th>
                <th scope="col">{activeKey}</th>
                {comparisonKey && <th scope="col">{comparisonKey}</th>}
              </tr>
            </thead>
            <tbody>
              {activeData.map((v, i) => (
                <tr key={i}>
                  <th scope="row">{labels[i]}</th>
                  <td>{formatValue(v)}</td>
                  {comparisonKey && <td>{comparisonAt(i) ?? "-"}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

interface TooltipProps {
  monthLabel: string
  activeLabel: string
  activeValue: string
  comparisonLabel?: string
  comparisonValue?: string
  x: number
  y: number
  w: number
}

function Tooltip({
  monthLabel,
  activeLabel,
  activeValue,
  comparisonLabel,
  comparisonValue,
  x,
  y,
  w: W,
}: TooltipProps) {
  const padX = 14
  const padY = 12
  const lineGap = 6
  const monthFontSize = 13
  const valueFontSize = 14
  const labelFontSize = 13

  const showComparison = comparisonLabel !== undefined && comparisonValue !== undefined
  const longestText = Math.max(
    monthLabel.length,
    activeLabel.length + activeValue.length,
    showComparison ? (comparisonLabel ?? "").length + (comparisonValue ?? "").length : 0,
  )
  const tooltipW = Math.max(160, longestText * 7 + 60)
  const rowHeight = valueFontSize + lineGap
  const tooltipH = padY * 2 + monthFontSize + lineGap + rowHeight + (showComparison ? rowHeight : 0)

  let tx = x - tooltipW / 2
  let ty = y - tooltipH - 14
  if (tx < PAD.left) tx = PAD.left
  if (tx + tooltipW > W - PAD.right) tx = W - PAD.right - tooltipW
  if (ty < PAD.top) ty = y + 18

  let cursorY = ty + padY + monthFontSize
  const monthY = cursorY
  cursorY += lineGap + valueFontSize
  const activeY = cursorY
  const comparisonY = cursorY + rowHeight

  return (
    // biome-ignore lint/a11y/noAriaHiddenOnFocusable: the tooltip takes no focus
    <g data-slot="chart-tooltip" pointerEvents="none" aria-hidden="true">
      <line
        x1={x}
        y1={PAD.top}
        x2={x}
        y2={PAD.top + (H - PAD.top - PAD.bottom)}
        stroke="var(--color-dark-300)"
        strokeWidth="1"
        strokeDasharray="3 3"
      />
      <circle cx={x} cy={y} r={6} fill="#fff" stroke={LINE_COLOR} strokeWidth="3" />

      <rect x={tx} y={ty} width={tooltipW} height={tooltipH} rx={6} fill="var(--color-dark-900)" />
      <text
        x={tx + padX}
        y={monthY}
        fontSize={monthFontSize}
        fontWeight={600}
        fill="var(--color-dark-400)"
      >
        {monthLabel}
      </text>
      <text
        x={tx + padX}
        y={activeY}
        fontSize={labelFontSize}
        fontWeight={500}
        fill="var(--color-dark-300)"
      >
        {activeLabel}
      </text>
      <text
        x={tx + tooltipW - padX}
        y={activeY}
        fontSize={valueFontSize}
        fontWeight={600}
        fill="#fff"
        textAnchor="end"
      >
        {activeValue}
      </text>
      {showComparison && (
        <>
          <text
            x={tx + padX}
            y={comparisonY}
            fontSize={labelFontSize}
            fontWeight={500}
            fill="var(--color-dark-300)"
          >
            {comparisonLabel}
          </text>
          <text
            x={tx + tooltipW - padX}
            y={comparisonY}
            fontSize={valueFontSize}
            fontWeight={600}
            fill="var(--color-dark-300)"
            textAnchor="end"
          >
            {comparisonValue}
          </text>
        </>
      )}
    </g>
  )
}
