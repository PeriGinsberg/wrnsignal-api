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
import { T, btnPrimary, btnSecondary, card, fieldWrap, input, selectDark, selectDarkOption } from "../../../../lib/dashboard-theme"
import { TYPE } from "../../../../lib/theme/surfaces"
import { authFetch } from "../_tasks/taskClient"
import { BackToDashboard } from "../BackToDashboard"
import type { IntelListCompany } from "../../../api/coach/intel/companies/route"
import { displayName, shortDate } from "../../../../lib/intel/view"
import { AddPanel, type Added } from "./AddPanel"
import { blueLabel, callout, chip, chipPeach, frame, IconBuilding, IconFilter, IntelCard, IntelHeader, QuickPill, RangeSwitch, rowCss, WRN } from "./ui"
import { INDUSTRY_TAGS, ROLE_TAG_NAMES } from "../../../../lib/intel/roles"
import { METROS, REGIONS } from "../../../../lib/intel/regions"
import { NO_FILTERS, SORTS, anyFilterOn, companyMatches, jobFiltersOn, matchingJobs, sortRows, type IntelFilters, type SinceKey, type SortKey } from "../../../../lib/intel/filters"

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
  const [multiClients, setMultiClients] = useState(false)
  const [adding, setAdding] = useState(false)
  const [readOnly, setReadOnly] = useState(false) // read-only preview: no "+ Add", as on the Jobs tab
  const [added, setAdded] = useState<Added | null>(null)
  const [reload, setReload] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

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
        setReadOnly(!!j.readOnly)
      } catch (e: any) {
        if (live) setError(e?.message ?? String(e))
      }
    })()
    return () => { live = false }
  }, [reload])

  // How many companies each option would find on its own, for the option labels.
  const optionCounts = useMemo(() => {
    const role = new Map<string, number>(), region = new Map<string, number>(), metro = new Map<string, number>(), industry = new Map<string, number>()
    const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1)
    for (const c of companies ?? []) {
      for (const r of new Set(c.savedJobs.map((j) => j.role).filter((x): x is string => !!x))) bump(role, r)
      for (const r of new Set(c.savedJobs.flatMap((j) => j.regions))) bump(region, r)
      for (const m of new Set<string>([...c.savedJobs.flatMap((j) => j.metros), ...(c.metro ? [c.metro] : [])])) bump(metro, m)
      for (const t of c.industry) bump(industry, t)
    }
    return { role, region, metro, industry }
  }, [companies])

  const jobOn = jobFiltersOn(f)
  const rows = useMemo(() => {
    const k = squash(q)
    const now = Date.now()
    const hit = (companies ?? []).filter((c) => (!k || c.search.includes(k)) && (!multiClients || c.clients >= 2) && companyMatches(c, f, now))
    const scored = hit.map((c) => ({ c, name: displayName(c.name), contacts: c.contacts, matching: jobOn ? matchingJobs(c, f, now) : c.jobs }))
    return sortRows(scored, sort)
  }, [companies, q, f, jobOn, sort, multiClients])
  useEffect(() => setShown(PAGE), [q, f, multiClients])
  const filtered = !!q || anyFilterOn(f) || multiClients
  // Quick pill counts: every other filter held, the pill's own swapped in.
  const pillCounts = useMemo(() => {
    const k = squash(q), now = Date.now(), all = (companies ?? []).filter((c) => !k || c.search.includes(k))
    const n = (g: IntelFilters, multi: boolean) => all.filter((c) => (!multi || c.clients >= 2) && companyMatches(c, g, now)).length
    return { d14: n({ ...f, since: "14" }, multiClients), multiClients: n(f, true), contacts: n({ ...f, hasContacts: true }, multiClients) }
  }, [companies, q, f, multiClients])

  // "Export for Erin": the companies these filters match, in this order, as one .xlsx.
  async function exportForErin() {
    setExporting(true); setExportError(null)
    try {
      const res = await authFetch("/api/coach/intel/export", { method: "POST", body: JSON.stringify({ companyIds: rows.map((r) => r.c.id) }) })
      if (!res.ok) { const j = await res.json().catch(() => null); setExportError(j?.error ?? `HTTP ${res.status}`); return }
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "intel-export.xlsx"
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement("a"); a.href = url; a.download = name; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (e: any) {
      setExportError(e?.message ?? String(e))
    } finally {
      setExporting(false)
    }
  }

  return (
    <div style={frame}>
      <style>{`.ci-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 20px; padding: 12px 16px; color: ${WRN.navy}; text-decoration: none; }
        ${rowCss("ci-row")}`}</style>
      <BackToDashboard />
      <IntelHeader active="companies" blurb="Every company SIGNAL has proof of, with the saved jobs and contacts behind it. Updated nightly."
        action={readOnly ? undefined : <button type="button" style={{ ...btnPrimary, background: WRN.navy, color: "#FFFFFF", border: "none", minHeight: 34, padding: "0 16px", fontSize: TYPE.secondary }} onClick={() => setAdding(true)}>+ Add</button>} />
      <AddPanel open={adding && !readOnly} onClose={() => setAdding(false)} onAdded={(a) => { setAdding(false); setAdded(a); setReload((n) => n + 1) }} />
      {added && (
        <div role="status" style={{ ...callout, padding: "10px 16px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span style={{ flex: 1 }}>{added.note}</span>
          {added.href && <a href={added.href} style={{ color: WRN.blue, fontWeight: 700, textDecoration: "none" }}>Open</a>}
          <button type="button" style={{ background: "none", border: "none", padding: 0, cursor: "pointer", font: "inherit", color: WRN.muted }} onClick={() => setAdded(null)} aria-label="Dismiss">✕</button>
        </div>
      )}

      <IntelCard icon={<IconFilter />} title="Filters" color={WRN.blue}
        headerRight={filtered ? <button type="button" style={{ ...btnSecondary, minHeight: 32, padding: "0 12px", fontSize: TYPE.secondary }} onClick={() => { setF(NO_FILTERS); setMultiClients(false); setQ("") }}>Reset</button> : undefined}>
        <div role="group" aria-label="Quick filters" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
          <QuickPill label="Last 14 days" n={pillCounts.d14} color={WRN.blue} on={f.since === "14"} onClick={() => set({ since: f.since === "14" ? "any" : "14" })} />
          <QuickPill label="2+ clients" n={pillCounts.multiClients} color={WRN.teal} on={multiClients} onClick={() => setMultiClients((v) => !v)} />
          <QuickPill label="Has contacts" n={pillCounts.contacts} color={WRN.orange} on={f.hasContacts} onClick={() => set({ hasContacts: !f.hasContacts })} />
        </div>
        <label style={{ ...blueLabel, display: "flex", flexDirection: "column", gap: 6 }}>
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
        </div>
        {jobOn && (
          <div style={{ ...callout, marginTop: 14, padding: "8px 14px", fontSize: TYPE.secondary }}>Role, region, metro and the time range must all hold on the same saved job.</div>
        )}
      </IntelCard>

      {error && <div style={{ ...card, padding: 16, color: T.ERROR, background: T.ERROR_BG }}>Could not load Company Intel: {error}</div>}
      <IntelCard icon={<IconBuilding />} title="Companies" color={WRN.orange} count={companies ? rows.length : undefined}
        headerRight={<>
          <button type="button" style={{ ...btnSecondary, minHeight: 34, padding: "0 12px", fontSize: TYPE.secondary, opacity: exporting || !rows.length ? 0.55 : 1, cursor: exporting || !rows.length ? "not-allowed" : "pointer" }}
            disabled={exporting || !companies || !rows.length} onClick={exportForErin} title="Download these companies and their contacts as an Excel file">
            {exporting ? "Exporting…" : "Export for Erin"}
          </button>
          <RangeSwitch value={f.since} onChange={(since) => set({ since: since as SinceKey })} />
          <select style={{ ...selectDark, height: 34, width: "auto", fontSize: TYPE.secondary }} value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort">
            {SORTS.map((x) => <option key={x.key} style={selectDarkOption} value={x.key}>{x.key === "most" && !jobOn ? "Most saved jobs" : x.label}</option>)}
          </select>
        </>}>
        {!companies && !error && <div style={{ color: WRN.muted }}>Loading companies…</div>}
        {companies && (
          <>
            {exportError && <div style={{ ...card, padding: "8px 14px", marginBottom: 10, color: T.ERROR, background: T.ERROR_BG }}>Could not export: {exportError}</div>}
            <div style={{ color: WRN.muted, fontSize: TYPE.secondary, marginBottom: 10 }}>
              {filtered ? `${rows.length.toLocaleString()} of ${companies.length.toLocaleString()} companies` : `${companies.length.toLocaleString()} companies`} · {sort === "az" ? "A to Z" : sort === "za" ? "Z to A" : jobOn ? "most matching saved jobs first" : "most saved jobs first"}
            </div>
            {rows.length === 0 && (
              <div style={{ color: WRN.muted }}>
                {filtered && !q ? "No company matches these filters. Try fewer filters or All in the time range." : `No company matches "${q}". Try a shorter name.`}
              </div>
            )}
            {rows.length > 0 && (
              <div style={{ border: `1px solid ${WRN.line}`, borderRadius: 18 }}>
                {rows.slice(0, shown).map(({ c, matching }) => (
                  <a key={c.id} className="ci-row" href={`/dashboard/coach/intel/${c.id}`}>
                    <span style={{ flex: "1 1 240px", minWidth: 0, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <b style={{ fontSize: TYPE.body }}>{displayName(c.name)}</b>
                      {c.industry.map((t) => <span key={t} style={chip}>{t}</span>)}
                      {c.byCoach && <span style={chipPeach}>Added by coach</span>}
                    </span>
                    {jobOn ? <Stat n={matching} word="matching job" width={130} /> : <Stat n={c.jobs} word="saved job" />}
                    <Stat n={c.clients} word="client" />
                    <span style={{ width: 96 }}>{c.contacts > 0 && <Stat n={c.contacts} word="contact" />}</span>
                    <span style={{ width: 150, whiteSpace: "nowrap", color: WRN.muted, fontSize: TYPE.secondary }}>{c.lastSeen ? `Last seen ${shortDate(c.lastSeen)}` : c.byCoach ? "No saved jobs yet" : "Networking only"}</span>
                  </a>
                ))}
              </div>
            )}
            {rows.length > shown && <div style={{ display: "flex", justifyContent: "center", marginTop: 14 }}><button type="button" style={btnSecondary} onClick={() => setShown((n) => n + PAGE)}>Show {PAGE} more</button></div>}
          </>
        )}
      </IntelCard>
    </div>
  )
}

function Pick({ label, value, onChange, options, all }: {
  label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; all?: string
}) {
  return (
    <label style={fieldWrap}>
      <span style={blueLabel}>{label}</span>
      <select style={selectDark} value={value} onChange={(e) => onChange(e.target.value)}>
        {all && <option style={selectDarkOption} value="">{all}</option>}
        {options.map((o) => <option key={o.value} style={selectDarkOption} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  )
}

function Stat({ n, word, width = 96 }: { n: number; word: string; width?: number }) {
  return (
    <span style={{ width, whiteSpace: "nowrap", fontSize: TYPE.secondary, color: n ? WRN.navy : WRN.muted }}>
      <b>{n.toLocaleString()}</b> {word}{n === 1 ? "" : "s"}
    </span>
  )
}
