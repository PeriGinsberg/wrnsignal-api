"use client"

// Company Intel: the shared company database (intel_companies), read-only.
// Every company SIGNAL has proof of, filled nightly by the intel sync
// (lib/intel/sync.ts). Search matches every spelling we hold. A row opens the
// company page. Open only to INTEL_VIEWER_PROFILE_IDS (app/api/coach/intel).
// Decisions: docs/intel-database-decisions.md.

import { useEffect, useMemo, useState } from "react"
import { T, btnSecondary, card, input } from "../../../../lib/dashboard-theme"
import { TYPE } from "../../../../lib/theme/surfaces"
import { authFetch } from "../_tasks/taskClient"
import { BackToDashboard } from "../BackToDashboard"
import type { IntelListCompany } from "../../../api/coach/intel/companies/route"
import { displayName, shortDate } from "../../../../lib/intel/view"
import { chip } from "./ui"

const PAGE = 50
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

export default function CompanyIntelPage() {
  const [companies, setCompanies] = useState<IntelListCompany[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState("")
  const [shown, setShown] = useState(PAGE)

  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const res = await authFetch("/api/coach/intel/companies")
        const j = await res.json().catch(() => null)
        if (!live) return
        if (res.status === 403) { setError("Company Intel is not open to this account."); return }
        if (!res.ok || !j?.ok) { setError(j?.error ?? `HTTP ${res.status}`); return }
        setCompanies(j.companies)
      } catch (e: any) {
        if (live) setError(e?.message ?? String(e))
      }
    })()
    return () => { live = false }
  }, [])

  const rows = useMemo(() => {
    const k = squash(q)
    return k ? (companies ?? []).filter((c) => c.search.includes(k)) : companies ?? []
  }, [companies, q])
  useEffect(() => setShown(PAGE), [q])

  return (
    <div style={{ padding: "24px max(16px, env(safe-area-inset-right, 0px)) 48px max(16px, env(safe-area-inset-left, 0px))", maxWidth: 1280, margin: "0 auto", color: T.TEXT, display: "flex", flexDirection: "column", gap: 16 }}>
      <style>{`.ci-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 20px; padding: 12px 16px; color: ${T.TEXT}; text-decoration: none; border-top: 1px solid ${T.BORDER_SOFT}; }
        .ci-row:first-child { border-top: none; }
        .ci-row:hover, .ci-row:focus-visible { background: ${T.ROW_HOVER}; outline: none; }`}</style>
      <BackToDashboard />
      <div>
        <h1 style={{ fontSize: TYPE.title, fontWeight: 900, margin: 0 }}>Company Intel</h1>
        <p style={{ margin: "4px 0 0", color: T.MUTED }}>Every company SIGNAL has proof of, with the saved jobs and contacts behind it. Updated nightly.</p>
      </div>

      <div style={{ ...card, padding: 16 }}>
        <label style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: TYPE.label, fontWeight: 900, letterSpacing: 0.4, color: T.MUTED, textTransform: "uppercase" }}>
          Search companies
          <input style={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Deloitte, Capital One" autoFocus />
        </label>
      </div>

      {error && <div style={{ ...card, padding: 16, color: T.ERROR, background: T.ERROR_BG }}>Could not load Company Intel: {error}</div>}
      {!companies && !error && <div style={{ color: T.MUTED }}>Loading companies…</div>}
      {companies && (
        <>
          <div style={{ color: T.MUTED, fontSize: TYPE.secondary }}>
            <b style={{ color: T.TEXT }}>{rows.length.toLocaleString()}</b> {q ? `of ${companies.length.toLocaleString()} ` : ""}companies · most saved jobs first
          </div>
          {rows.length === 0 && <div style={{ ...card, padding: 24, color: T.MUTED }}>No company matches "{q}". Try a shorter name.</div>}
          {rows.length > 0 && (
            <div style={{ ...card, padding: 0, overflow: "hidden" }}>
              {rows.slice(0, shown).map((c) => (
                <a key={c.id} className="ci-row" href={`/dashboard/coach/intel/${c.id}`}>
                  <span style={{ flex: "1 1 240px", minWidth: 0, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <b style={{ fontSize: TYPE.body }}>{displayName(c.name)}</b>
                    {c.industry.map((t) => <span key={t} style={chip}>{t}</span>)}
                  </span>
                  <Stat n={c.jobs} word="saved job" />
                  <Stat n={c.clients} word="client" />
                  <span style={{ width: 96 }}>{c.contacts > 0 && <Stat n={c.contacts} word="contact" />}</span>
                  <span style={{ width: 150, whiteSpace: "nowrap", color: T.MUTED, fontSize: TYPE.secondary }}>{c.lastSeen ? `Last seen ${shortDate(c.lastSeen)}` : "Networking only"}</span>
                </a>
              ))}
            </div>
          )}
          {rows.length > shown && <button type="button" style={{ ...btnSecondary, alignSelf: "center" }} onClick={() => setShown((n) => n + PAGE)}>Show {PAGE} more</button>}
        </>
      )}
    </div>
  )
}

function Stat({ n, word }: { n: number; word: string }) {
  return (
    <span style={{ width: 96, fontSize: TYPE.secondary, color: n ? T.TEXT : T.MUTED }}>
      <b>{n.toLocaleString()}</b> {word}{n === 1 ? "" : "s"}
    </span>
  )
}
