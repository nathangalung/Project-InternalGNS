import { Link } from "@tanstack/react-router"
import EntityLink from "@/components/shared/EntityLink"
import { useTrailState } from "@/hooks/useNavTrail"
import { formatNumber } from "@/lib/format"
import { ui } from "@/lib/ui"
import type { Finding, FindingLink } from "./findings"

// What to decide, with its records.
export default function FindingList({ findings }: { findings: Finding[] }) {
  if (findings.length === 0) return null
  return (
    <section aria-labelledby="findings-title" className="flex flex-col gap-3">
      <h2 id="findings-title" className={ui.sectionTitle}>
        Temuan dan Saran
      </h2>
      <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 lg:grid-cols-2 lg:[&>:last-child:nth-child(odd)]:col-span-2">
        {findings.map((f) => (
          <li key={f.key} className="rounded-lg border border-dark-200 bg-white px-5 py-4">
            <h3 className="m-0 text-sm font-semibold text-dark-900 [overflow-wrap:anywhere]">
              {f.title}
            </h3>
            <p className="m-0 mt-0.5 text-[13px] text-dark-600 [overflow-wrap:anywhere]">
              {f.text}
            </p>
            <ul className="m-0 mt-1.5 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[13px]">
              {f.links.map((l) => (
                <li key={l.label} className="min-w-0 [overflow-wrap:anywhere]">
                  <FindingAction link={l} />
                </li>
              ))}
              {f.rest ? (
                <li className="text-dark-600">dan {formatNumber(f.rest)} lainnya</li>
              ) : null}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  )
}

function FindingAction({ link }: { link: FindingLink }) {
  const trail = useTrailState()
  if (link.kind === "client" || link.kind === "product") {
    return (
      <EntityLink kind={link.kind} id={link.id}>
        {link.label}
      </EntityLink>
    )
  }
  return link.kind === "receivables" ? (
    <Link to="/receivables" state={trail} className={ui.entityLink}>
      {link.label}
    </Link>
  ) : (
    <Link
      to="/dashboard/rankings"
      search={(old) => ({ from: old.from, to: old.to, sort: "profit" as const })}
      state={trail}
      className={ui.entityLink}
    >
      {link.label}
    </Link>
  )
}
