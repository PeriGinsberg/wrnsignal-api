"use client"

// Company Intel: the shared company database (intel_companies), read-only.
// Every company SIGNAL has proof of, filled nightly by the intel sync
// (lib/intel/sync.ts). Search matches every spelling we hold. A row opens the
// company page. Open only to INTEL_VIEWER_PROFILE_IDS (app/api/coach/intel).
// Filters: role, industry, region, metro, saved since, has contacts, and a sort
// (lib/intel/filters.ts). Role, region, metro and saved since must hold on the same
// saved job; tags come from Claude (docs/intel-tagging-plan.md).
// Decisions: docs/intel-database-decisions.md.

import { useEffect, useMemo, useState } from "react"
import { T, btnSecondary, card, fieldLabel, fieldWrap, input, selectDark, selectDarkOption } from "../../../../lib/dashboard-theme"
import { TYPE } from "../../../../lib/theme/surfaces"
import { authFetch } from "../_tasks/taskClient"
import { BackToDashboard } from "../BackToDashboard"
import type { IntelListCompany } from "../../../api/coach/intel/companies/route"
import { displayName, shortDate } from "../../../../lib/intel/view"
import { chip } from "./ui"
import { INDUSTRY_TAGS, ROLE_TAG_NAMES } from "../../../../lib/intel/roles"
import { METROS, REGIONS } from "../../../../lib/intel/regions"
import { NO_FILTERS, SINCE, SORTS, anyFilterOn, companyMatches, jobFiltersOn, matchingJobs, sortRows, type IntelFilters, type SinceKey, type SortKey } from "../../../../lib/intel/filters"

const PAGE = 50
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

export default function CompanyIntelPage() {
  const [companies, setCompanies] = useState<IntelListCompany[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState("")
  const [shown, setShown] = useState(PAGE)
  const [f, setF] = useState<IntelFilters>(NO_FILTERS)
  const set = (patch: Partial<IntelFilters>) => setF((cur) => ({ ...cur, ...patch }))
  const [sort, setSort] = useState<SortKey>("most")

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

  // How many companies each option would find on its own, for the option labels.
  const optionCounts = useMemo(() => {
    const role = new Map<string, number>(), region = new Map<string, number>(), metro = new Map<string, number>(), industry = new Map<string, number>()
    const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1)
    for (const c of companies ?? []) {
      for (const r of new Set(c.savedJobs.map((j) => j.role).filter((x): x is string => !!x))) bump(role, r)
      for (const r of new Set(c.savedJobs.flatMap((j) => j.regions))) bump(region, r)
      for (const m of new Set(c.savedJobs.flatMap((j) => j.metros))) bump(metro, m)
      for (const t of c.industry) bump(industry, t)
    }
    return { role, region, metro, industry }
  }, [companies])

  const jobOn = jobFiltersOn(f)
  const rows = useMemo(() => {
    const k = squash(q)
    const now = Date.now()
    const hit = (companies ?? []).filter((c) => (!k || c.search.includes(k)) && companyMatches(c, f, now))
    const scored = hit.map((c) => ({ c, name: displayName(c.name), contacts: c.contacts, matching: jobOn ? matchingJobs(c, f, now) : c.jobs }))
    return sortRows(scored, sort)
  }, [companies, q, f, jobOn, sort])
  useEffect(() => setShown(PAGE), [q, f])
  const filtered = !!q || anyFilterOn(f)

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
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12, marginTop: 14, alignItems: "end" }}>
          <Pick label="Role" value={f.role} onChange={(role) => set({ role })} all="Any role"
            options={[...ROLE_TAG_NAMES].sort().map((r) => ({ value: r, label: `${r} (${optionCounts.role.get(r) ?? 0})` }))} />
          <Pick label="Industry" value={f.industry} onChange={(industry) => set({ industry })} all="Any industry"
            options={[...INDUSTRY_TAGS].sort().map((t) => ({ value: t, label: `${t} (${optionCounts.industry.get(t) ?? 0})` }))} />
          <Pick label="Region" value={f.region} onChange={(region) => set({ region })} all="Any region"
            options={REGIONS.map((r) => ({ value: r, label: `${r} (${optionCounts.region.get(r) ?? 0})` }))} />
          <Pick label="Metro" value={f.metro} onChange={(metro) => set({ metro })} all="Any metro"
            options={METROS.map((m) => ({ value: m, label: `${m} (${optionCounts.metro.get(m) ?? 0})` }))} />
          <Pick label="Saved since" value={f.since} onChange={(since) => set({ since: since as SinceKey })}
            options={SINCE.map((x) => ({ value: x.key, label: x.label }))} />
          <label style={{ display: "flex", alignItems: "center", gap: 8, height: 44, cursor: "pointer", fontWeight: 700 }}>
            <input type="checkbox" checked={f.hasContacts} onChange={(e) => set({ hasContacts: e.target.checked })} style={{ width: 18, height: 18 }} />
            Has contacts
          </label>
          <Pick label="Sort" value={sort} onChange={(v) => setSort(v as SortKey)}
            options={SORTS.map((x) => ({ value: x.key, label: x.key === "most" && !jobOn ? "Most saved jobs" : x.label }))} />
        </div>
        {anyFilterOn(f) && (
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 12, flexWrap: "wrap" }}>
            <span style={{ color: T.MUTED, fontSize: TYPE.secondary }}>
              {jobOn ? "Role, region, metro and saved since must all hold on the same saved job." : "Filters on."}
            </span>
            <button type="button" style={btnSecondary} onClick={() => setF(NO_FILTERS)}>Clear filters</button>
          </div>
        )}
      </div>

      {error && <div style={{ ...card, padding: 16, color: T.ERROR, background: T.ERROR_BG }}>Could not load Company Intel: {error}</div>}
      {!companies && !error && <div style={{ color: T.MUTED }}>Loading companies…</div>}
      {companies && (
        <>
          <div style={{ color: T.MUTED, fontSize: TYPE.secondary }}>
            <b style={{ color: T.TEXT }}>{rows.length.toLocaleString()}</b> {filtered ? `of ${companies.length.toLocaleString()} ` : ""}companies · {sort === "az" ? "A to Z" : sort === "za" ? "Z to A" : jobOn ? "most matching saved jobs first" : "most saved jobs first"}
          </div>
          {rows.length === 0 && (
            <div style={{ ...card, padding: 24, color: T.MUTED }}>
              {anyFilterOn(f) ? "No company matches these filters. Try fewer filters or a longer time window." : `No company matches "${q}". Try a shorter name.`}
            </div>
          )}
          {rows.length > 0 && (
            <div style={{ ...card, padding: 0, overflow: "hidden" }}>
              {rows.slice(0, shown).map(({ c, matching }) => (
                <a key={c.id} className="ci-row" href={`/dashboard/coach/intel/${c.id}`}>
                  <span style={{ flex: "1 1 240px", minWidth: 0, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <b style={{ fontSize: TYPE.body }}>{displayName(c.name)}</b>
                    {c.industry.map((t) => <span key={t} style={chip}>{t}</span>)}
                  </span>
                  {jobOn ? <Stat n={matching} word="matching job" width={130} /> : <Stat n={c.jobs} word="saved job" />}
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

function Pick({ label, value, onChange, options, all }: {
  label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; all?: string
}) {
  return (
    <label style={fieldWrap}>
      <span style={fieldLabel}>{label}</span>
      <select style={selectDark} value={value} onChange={(e) => onChange(e.target.value)}>
        {all && <option style={selectDarkOption} value="">{all}</option>}
        {options.map((o) => <option key={o.value} style={selectDarkOption} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  )
}

function Stat({ n, word, width = 96 }: { n: number; word: string; width?: number }) {
  return (
    <span style={{ width, whiteSpace: "nowrap", fontSize: TYPE.secondary, color: n ? T.TEXT : T.MUTED }}>
      <b>{n.toLocaleString()}</b> {word}{n === 1 ? "" : "s"}
    </span>
  )
}
