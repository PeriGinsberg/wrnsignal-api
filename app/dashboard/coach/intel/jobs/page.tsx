"use client"

// Intel, Jobs tab: one row per job that clients saved, across every coach's clients.
// Saves are grouped by lib/intel/jobs.ts (same company + same title, or the
// same posting link); "2 postings" when a row's links name different postings.
// Opens on the last 14 days. Filters are Company Intel's (lib/intel/filters.ts),
// applied to the job's saves; plus posting status, Open unless a coach marked
// it Closed (intel_job_closed). "Add to client" opens that client's Source a
// Job form, filled from the job. Data: app/api/coach/intel/jobs. Open only to
// INTEL_VIEWER_PROFILE_IDS, like Company Intel.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { T, btnPrimary, btnSecondary, card, fieldWrap, input, selectDark, selectDarkOption } from "../../../../../lib/dashboard-theme"
import { TYPE } from "../../../../../lib/theme/surfaces"
import { authFetch } from "../../_tasks/taskClient"
import { BackToDashboard } from "../../BackToDashboard"
import type { IntelJobRow } from "../../../../api/coach/intel/jobs/route"
import type { IntelJobSaveDetail } from "../../../../api/coach/intel/jobs/description/route"
import { SlideInPanel } from "../../../../../components/ui/SlideInPanel"
import { displayName, safeUrl, shortDate } from "../../../../../lib/intel/view"
import { blueLabel, callout, chip, chipMuted, chipOk, chipPeach, Dot, fmtDate, frame, IntelHeader, linkStyle, rowCss, sectionLabel, WRN } from "../ui"
import { INDUSTRY_TAGS, ROLE_TAG_NAMES } from "../../../../../lib/intel/roles"
import { METROS, REGIONS } from "../../../../../lib/intel/regions"
import { NO_FILTERS, SINCE, anyFilterOn, companyMatches, type IntelFilters, type SinceKey } from "../../../../../lib/intel/filters"

const PAGE = 50
const START: IntelFilters = { ...NO_FILTERS, since: "14" }
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
type Status = "open" | "closed" | "all"
type Sort = "latest" | "clients" | "az"
type Client = { client_profile_id: string; name: string | null; email: string | null }
type Detail = { loading: boolean; error?: string; description?: string | null; saves?: IntelJobSaveDetail[] }
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "") } catch { return u } }

export default function IntelJobsPage() {
  const [jobs, setJobs] = useState<IntelJobRow[] | null>(null)
  const [clients, setClients] = useState<Client[]>([])
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<{ text: string; undo?: () => void } | null>(null)
  const [q, setQ] = useState("")
  const [shown, setShown] = useState(PAGE)
  const [f, setF] = useState<IntelFilters>(START)
  const set = (patch: Partial<IntelFilters>) => setF((cur) => ({ ...cur, ...patch }))
  const [status, setStatus] = useState<Status>("open")
  const [sort, setSort] = useState<Sort>("latest")
  const [openLinks, setOpenLinks] = useState<string | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const [pick, setPick] = useState("")
  const [readOnly, setReadOnly] = useState(false)
  const [panel, setPanel] = useState<string | null>(null)
  const [details, setDetails] = useState<Record<string, Detail>>({})
  const closePanel = useCallback(() => setPanel(null), [])

  // The job panel: the saved description and who saved it, loaded once per job.
  async function openPanel(job: IntelJobRow) {
    setPanel(job.key)
    if (details[job.key] && !details[job.key].error) return
    setDetails((d) => ({ ...d, [job.key]: { loading: true } }))
    try {
      const r = await authFetch(`/api/coach/intel/jobs/description?saves=${job.saveIds.slice(0, 50).join(",")}`)
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) throw new Error(j?.error || `HTTP ${r.status}`)
      setDetails((d) => ({ ...d, [job.key]: { loading: false, description: j.description, saves: j.saves } }))
    } catch (e) {
      setDetails((d) => ({ ...d, [job.key]: { loading: false, error: e instanceof Error ? e.message : String(e) } }))
    }
  }

  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const [res, cRes] = await Promise.all([authFetch("/api/coach/intel/jobs"), authFetch("/api/coach/clients")])
        const j = await res.json().catch(() => null)
        const c = await cRes.json().catch(() => null)
        if (!live) return
        if (res.status === 403) { setError("Intel is not open to this account."); return }
        if (!res.ok || !j?.ok) { setError(j?.error ?? `HTTP ${res.status}`); return }
        setJobs(j.jobs)
        setReadOnly(!!j.readOnly)
        const list: Client[] = (c?.clients ?? []).filter((x: Client) => x.client_profile_id)
        setClients(list.sort((a, b) => (a.name || a.email || "").localeCompare(b.name || b.email || "")))
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => { live = false }
  }, [])

  const optionCounts = useMemo(() => {
    const role = new Map<string, number>(), region = new Map<string, number>(), metro = new Map<string, number>(), industry = new Map<string, number>()
    const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1)
    for (const j of jobs ?? []) {
      for (const r of new Set(j.savedJobs.map((s) => s.role).filter((x): x is string => !!x))) bump(role, r)
      for (const r of new Set(j.savedJobs.flatMap((s) => s.regions))) bump(region, r)
      for (const m of new Set(j.savedJobs.flatMap((s) => s.metros))) bump(metro, m)
      for (const t of j.industry) bump(industry, t)
    }
    return { role, region, metro, industry }
  }, [jobs])

  const rows = useMemo(() => {
    const k = squash(q), now = Date.now()
    const hit = (jobs ?? []).filter((j) =>
      (!k || j.search.includes(k)) &&
      (status === "all" || (status === "closed") === j.closed) &&
      companyMatches(j, f, now))
    const byTitle = (a: IntelJobRow, b: IntelJobRow) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
    if (sort === "az") return hit.sort(byTitle)
    if (sort === "clients") return hit.sort((a, b) => b.clients - a.clients || b.lastSaved.localeCompare(a.lastSaved))
    return hit.sort((a, b) => b.lastSaved.localeCompare(a.lastSaved) || byTitle(a, b))
  }, [jobs, q, f, status, sort])
  useEffect(() => setShown(PAGE), [q, f, status, sort])
  // anything other than the opening view (last 14 days, open postings)
  const filtersOn = anyFilterOn({ ...f, since: "any" }) || f.since !== "14" || status !== "open"

  async function setClosed(job: IntelJobRow, closed: boolean, quiet = false) {
    const flip = (v: boolean) => setJobs((cur) => cur && cur.map((x) => (x.key === job.key ? { ...x, closed: v } : x)))
    flip(closed)
    try {
      const r = await authFetch("/api/coach/intel/jobs/status", { method: "POST", body: JSON.stringify({ saveIds: job.saveIds, status: closed ? "closed" : "open" }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) throw new Error(j?.error || `HTTP ${r.status}`)
      if (!quiet) setNote({ text: `${job.title} marked ${closed ? "Closed" : "Open"}.`, undo: () => setClosed(job, !closed, true) })
    } catch (e) {
      flip(!closed)
      setNote({ text: `Could not mark ${job.title} ${closed ? "Closed" : "Open"}: ${e instanceof Error ? e.message : String(e)}` })
    }
  }

  function addToClient(job: IntelJobRow) {
    if (!pick) return
    const qs = new URLSearchParams({ tab: "source", sc_title: job.title, sc_company: displayName(job.company.name), sc_url: job.links[0] ?? "", intel_saves: job.saveIds.slice(0, 50).join(",") })
    window.open(`/dashboard/coach/clients/${pick}?${qs}`, "_blank", "noopener")
    const c = clients.find((x) => x.client_profile_id === pick)
    setNote({ text: `Opened Source a Job for ${c?.name || c?.email || "the client"} in a new tab. Score it there to add it to their tracker.` })
    setAdding(null); setPick("")
  }

  const offTitle = readOnly ? "Off in the read-only preview" : undefined
  const addControls = (j: IntelJobRow) => adding === j.key ? (
    <>
      <select style={{ ...selectDark, minWidth: 180 }} value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Client">
        <option style={selectDarkOption} value="">Choose a client…</option>
        {clients.map((c) => <option key={c.client_profile_id} style={selectDarkOption} value={c.client_profile_id}>{c.name || c.email}</option>)}
      </select>
      <button type="button" style={btnPrimary} disabled={!pick} onClick={() => addToClient(j)}>Open Source a Job</button>
      <button type="button" style={btnSecondary} onClick={() => { setAdding(null); setPick("") }}>Cancel</button>
    </>
  ) : (
    <button type="button" style={btnSecondary} disabled={readOnly} title={offTitle} onClick={() => { setAdding(j.key); setPick("") }}>Add to client</button>
  )
  const solidNavy = { ...btnPrimary, background: WRN.navy, color: "#FFFFFF", border: "none", cursor: readOnly ? "not-allowed" : "pointer", opacity: readOnly ? 0.55 : 1 }
  const closeButton = (j: IntelJobRow) => (
    <button type="button" style={btnSecondary} disabled={readOnly} title={offTitle} onClick={() => setClosed(j, !j.closed)}>{j.closed ? "Reopen" : "Mark closed"}</button>
  )
  const statusChip = (j: IntelJobRow) => j.closed
    ? <span style={chipMuted}><Dot color={WRN.muted} />Closed</span>
    : <span style={chipOk}><Dot color={WRN.teal} />Open</span>
  const pj = panel ? jobs?.find((x) => x.key === panel) ?? null : null
  const pd = pj ? details[pj.key] : undefined

  return (
    <div style={frame}>
      <style>{`.ij-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 20px; padding: 12px 16px; }
        ${rowCss("ij-row")}
        .ij-link { background: none; border: none; padding: 0; cursor: pointer; font: inherit; }
        .ij-row { cursor: pointer; }
        .ij-title { background: none; border: none; padding: 0; cursor: pointer; font: inherit; color: ${WRN.navy}; text-align: left; }
        .ij-title:hover, .ij-title:focus-visible { color: ${WRN.blue}; text-decoration: underline; text-underline-offset: 3px; }`}</style>
      <BackToDashboard />
      <IntelHeader active="jobs" blurb="Every job a client saved, one row per job, newest first. Updated nightly." />

      <div style={{ ...card, padding: 20 }}>
        <div style={{ ...sectionLabel, marginBottom: 12 }}>Find a job</div>
        <label style={{ ...blueLabel, display: "flex", flexDirection: "column", gap: 6 }}>
          Search jobs
          <input style={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Job title or company, e.g. Brand Marketing, Deloitte" autoFocus />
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
            <input type="checkbox" checked={f.hasContacts} onChange={(e) => set({ hasContacts: e.target.checked })} style={{ width: 18, height: 18, accentColor: WRN.blue }} />
            Has contacts
          </label>
          <Pick label="Posting" value={status} onChange={(v) => setStatus(v as Status)}
            options={[{ value: "open", label: "Open" }, { value: "closed", label: "Closed" }, { value: "all", label: "Open and closed" }]} />
          <Pick label="Sort" value={sort} onChange={(v) => setSort(v as Sort)}
            options={[{ value: "latest", label: "Last saved" }, { value: "clients", label: "Most clients" }, { value: "az", label: "A to Z" }]} />
        </div>
        {filtersOn && (
          <div style={{ ...callout, display: "flex", alignItems: "center", gap: 12, marginTop: 14, padding: "8px 8px 8px 14px", flexWrap: "wrap" }}>
            <span style={{ flex: 1, fontSize: TYPE.secondary }}>Role, region, metro and saved since must all hold on the same save.</span>
            <button type="button" style={btnSecondary} onClick={() => { setF(START); setStatus("open") }}>Reset to the last 14 days</button>
          </div>
        )}
      </div>

      {readOnly && (
        <div role="note" style={{ ...callout, padding: "10px 16px", borderLeft: `4px solid ${WRN.orange}` }}>
          <b>Read-only preview of live data.</b> Mark closed and Add to client are turned off here, and nothing on this page can change data.
        </div>
      )}
      {note && (
        <div role="status" style={{ ...callout, padding: "10px 16px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span style={{ flex: 1 }}>{note.text}</span>
          {note.undo && <button type="button" style={btnSecondary} onClick={() => { note.undo!(); setNote(null) }}>Undo</button>}
          <button type="button" className="ij-link" style={{ color: WRN.muted }} onClick={() => setNote(null)} aria-label="Dismiss">✕</button>
        </div>
      )}
      {error && <div style={{ ...card, padding: 16, color: T.ERROR, background: T.ERROR_BG }}>Could not load Intel Jobs: {error}</div>}
      {!jobs && !error && <div style={{ color: WRN.muted }}>Loading jobs…</div>}
      {jobs && (
        <>
          <div style={{ color: WRN.muted, fontSize: TYPE.secondary }}>
            <b style={{ color: WRN.navy }}>{rows.length.toLocaleString()}</b> of {jobs.length.toLocaleString()} jobs · {sort === "az" ? "A to Z" : sort === "clients" ? "most clients first" : "last saved first"}
          </div>
          {rows.length === 0 && (
            <div style={{ ...card, padding: 24, color: WRN.muted }}>
              No job matches. {f.since !== "any" ? "Try a longer time window under Saved since." : "Try fewer filters."}
            </div>
          )}
          {rows.length > 0 && (
            <div style={{ ...card, padding: 0, overflow: "visible" }}>
              {rows.slice(0, shown).map((j) => {
                const link = safeUrl(j.links[0])
                return (
                  <div key={j.key} className="ij-row"
                    onClick={(e) => { if (!(e.target as HTMLElement).closest("a, button, select, input")) openPanel(j) }}>
                    <span style={{ flex: "1 1 280px", minWidth: 0 }}>
                      <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <button type="button" className="ij-title" onClick={() => openPanel(j)} title="Open the job's details">
                          <b style={{ fontSize: TYPE.body }}>{j.title}</b>
                        </button>
                        {statusChip(j)}
                      </span>
                      <span style={{ fontSize: TYPE.secondary, color: WRN.muted }}>
                        <a href={`/dashboard/coach/intel/${j.company.id}`} style={linkStyle}>{displayName(j.company.name)}</a>
                        {j.industry.map((t) => <span key={t} style={{ ...chip, marginLeft: 8 }}>{t}</span>)}
                      </span>
                    </span>
                    <span style={{ width: 150, fontSize: TYPE.secondary, color: j.city ? WRN.navy : WRN.muted }}>{j.city || "No city"}</span>
                    <span style={{ width: 90, whiteSpace: "nowrap", fontSize: TYPE.secondary }}><b>{j.clients}</b> client{j.clients === 1 ? "" : "s"}</span>
                    <span style={{ width: 130, whiteSpace: "nowrap", color: WRN.muted, fontSize: TYPE.secondary }}>Saved {shortDate(j.lastSaved)}</span>
                    <span style={{ width: 130, fontSize: TYPE.secondary, position: "relative" }}>
                      {j.links.length > 1 ? (
                        <button type="button" style={{ ...chipPeach, cursor: "pointer", font: "inherit", fontSize: TYPE.label, fontWeight: 700 }} aria-expanded={openLinks === j.key} onClick={() => setOpenLinks(openLinks === j.key ? null : j.key)}>
                          {j.links.length} postings <span aria-hidden="true">▾</span>
                        </button>
                      ) : link ? (
                        <a href={link} target="_blank" rel="noopener noreferrer" style={linkStyle}>Posting ↗</a>
                      ) : <span style={{ color: WRN.muted }}>No link</span>}
                      {openLinks === j.key && (
                        <span style={{ ...card, position: "absolute", top: "100%", right: 0, zIndex: 5, padding: 10, boxShadow: T.SHADOW_POPUP, display: "flex", flexDirection: "column", gap: 6, minWidth: 240 }}>
                          {j.links.map((u) => { const s = safeUrl(u); return s && <a key={u} href={s} target="_blank" rel="noopener noreferrer" style={linkStyle}>{host(u)} ↗</a> })}
                        </span>
                      )}
                    </span>
                    <span style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                      {addControls(j)}
                      {adding !== j.key && closeButton(j)}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
          {rows.length > shown && <button type="button" style={{ ...btnSecondary, alignSelf: "center" }} onClick={() => setShown((n) => n + PAGE)}>Show {PAGE} more</button>}
        </>
      )}

      <SlideInPanel open={!!pj} onClose={closePanel} title={pj?.title ?? ""}>
        {pj && (
          // Rows at full height (max-content), and the Posting box without card's overflow:hidden: a box that
          // clips its overflow has no minimum height, so a long description squeezed it to a strip.
          <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "16px 24px 24px", display: "grid", gridAutoRows: "max-content", alignContent: "start", gap: 18, color: WRN.navy }}>
            {/* Check the posting and close it in one place. */}
            <div style={{ ...callout, overflow: "visible", padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "space-between", flexWrap: "wrap" }}>
                <span style={blueLabel}>{pj.links.length > 1 ? `${pj.links.length} postings` : "Posting"}</span>
                {statusChip(pj)}
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <span style={{ flex: "1 1 200px", display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
                  {pj.links.map((u) => { const s = safeUrl(u); return s && <a key={u} href={s} target="_blank" rel="noopener noreferrer" title={u} style={{ ...linkStyle, overflowWrap: "normal", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{host(u)} ↗</a> })}
                  {!pj.links.some((u) => safeUrl(u)) && <span style={{ color: WRN.muted }}>No link saved</span>}
                </span>
                {closeButton(pj)}
              </div>
            </div>
            {adding === pj.key ? (
              <div style={{ display: "grid", gap: 8 }}>
                <select style={selectDark} value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Client">
                  <option style={selectDarkOption} value="">Choose a client…</option>
                  {clients.map((c) => <option key={c.client_profile_id} style={selectDarkOption} value={c.client_profile_id}>{c.name || c.email}</option>)}
                </select>
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" style={{ ...solidNavy, flex: 1, opacity: pick ? 1 : 0.55, cursor: pick ? "pointer" : "not-allowed" }} disabled={!pick} onClick={() => addToClient(pj)}>Open Source a Job</button>
                  <button type="button" style={btnSecondary} onClick={() => { setAdding(null); setPick("") }}>Cancel</button>
                </div>
              </div>
            ) : (
              <button type="button" style={{ ...solidNavy, width: "100%" }} disabled={readOnly} title={offTitle} onClick={() => { setAdding(pj.key); setPick("") }}>Add to client</button>
            )}

            <PanelField label="Company">
              <a href={`/dashboard/coach/intel/${pj.company.id}`} style={linkStyle}>{displayName(pj.company.name)}</a>
            </PanelField>
            <PanelField label="City">{pj.city || <span style={{ color: WRN.muted }}>No city</span>}</PanelField>
            <PanelField label="Tags">
              {(() => {
                const roles = [...new Set((pd?.saves ?? []).map((s) => s.role_tag).filter((x): x is string => !!x))]
                const titleOnly = !!pd?.saves?.length && pd.saves.every((s) => s.title_only)
                if (!roles.length && !pj.industry.length) return <span style={{ color: WRN.muted }}>{pd?.loading ? "Loading…" : "Not tagged yet"}</span>
                return (
                  <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {roles.map((r) => <span key={r} style={chip}>{r}</span>)}
                    {pj.industry.map((t) => <span key={t} style={chip}>{t}</span>)}
                    {titleOnly && <span style={chipPeach} title="No job description was saved, so this job was tagged from its title alone">Title only</span>}
                  </span>
                )
              })()}
            </PanelField>
            <PanelField label={`Saved by ${pj.clients} client${pj.clients === 1 ? "" : "s"}`}>
              {pd?.loading ? <span style={{ color: WRN.muted }}>Loading…</span> : pd?.error ? <span style={{ color: T.ERROR }}>Could not load: {pd.error}</span> : (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {(pd?.saves ?? []).map((s) => (
                    <div key={s.id}>{s.client} <span style={{ color: WRN.muted }}>· {fmtDate(s.saved_at)}{s.location ? ` · ${s.location}` : ""}</span></div>
                  ))}
                </div>
              )}
            </PanelField>
            <PanelField label="Job description">
              {pd?.loading ? <span style={{ color: WRN.muted }}>Loading…</span> : pd?.error ? null
                : pd?.description ? <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.55, overflowWrap: "anywhere" }}>{pd.description}</div>
                : <span style={{ color: WRN.muted }}>No description saved</span>}
            </PanelField>
          </div>
        )}
      </SlideInPanel>
    </div>
  )
}

function PanelField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div style={{ ...blueLabel, marginBottom: 6 }}>{label}</div>
      <div style={{ fontSize: TYPE.secondary }}>{children}</div>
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
