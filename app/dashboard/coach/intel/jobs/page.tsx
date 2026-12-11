"use client"

// Intel, Jobs tab: one row per job that clients saved, across every coach's clients.
// Saves are grouped by lib/intel/jobs.ts (same company + same title, or the
// same posting link); "2 postings" when a row's links name different postings.
// Laid out like Coach Home: a Filters card (blue edge) with quick pills and the
// Company Intel filters (lib/intel/filters.ts, applied to the job's saves), plus
// a Client filter; then a Jobs card (orange edge) with the 7 / 14 / 30 / All
// switch, rows under This week / Last week / Earlier. Opens on the last 14 days,
// Open postings. Picking a client shows every job saved for them (All), Open only.
// A row opens the job panel: posting links, Mark closed (intel_job_closed), Add
// to client (opens that client's Source a Job form, filled from the job), tags,
// who saved it, and the description. Data: app/api/coach/intel/jobs. Open only
// to INTEL_VIEWER_PROFILE_IDS, like Company Intel.

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { T, btnPrimary, btnSecondary, card, fieldWrap, input, selectDark, selectDarkOption } from "../../../../../lib/dashboard-theme"
import { TYPE } from "../../../../../lib/theme/surfaces"
import { authFetch } from "../../_tasks/taskClient"
import { Avatar } from "../../_tasks/TaskRow"
import { AddPanel } from "../AddPanel"
import { BackToDashboard } from "../../BackToDashboard"
import type { IntelJobRow } from "../../../../api/coach/intel/jobs/route"
import type { IntelJobSaveDetail } from "../../../../api/coach/intel/jobs/description/route"
import { SlideInPanel } from "../../../../../components/ui/SlideInPanel"
import { displayName, safeUrl, shortDate } from "../../../../../lib/intel/view"
import {
  blueLabel, callout, chip, chipMuted, chipOk, chipPeach, Dot, fmtDate, frame, IconBriefcase, IconFilter, IntelCard, IntelHeader,
  linkStyle, QuickPill, RangeSwitch, rowCss, weekBucket, WRN,
} from "../ui"
import { INDUSTRY_TAGS, ROLE_TAG_NAMES } from "../../../../../lib/intel/roles"
import { METROS, REGIONS } from "../../../../../lib/intel/regions"
import { NO_FILTERS, anyFilterOn, companyMatches, type IntelFilters, type SinceKey } from "../../../../../lib/intel/filters"

const PAGE = 50
const START: IntelFilters = { ...NO_FILTERS, since: "14" }
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
type Sort = "latest" | "clients" | "az"
type Client = { client_profile_id: string; name: string | null; email: string | null }
type Detail = { loading: boolean; error?: string; description?: string | null; saves?: IntelJobSaveDetail[] }
type Toggles = { closed: boolean; multiClients: boolean; multiPostings: boolean }
const NO_TOGGLES: Toggles = { closed: false, multiClients: false, multiPostings: false }
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, "") } catch { return u } }
const MAX_FACES = 4

export default function IntelJobsPage() {
  const [jobs, setJobs] = useState<IntelJobRow[] | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const [clients, setClients] = useState<Client[]>([])
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<{ text: string; undo?: () => void; href?: string } | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [reload, setReload] = useState(0)
  const [q, setQ] = useState("")
  const [shown, setShown] = useState(PAGE)
  const [f, setF] = useState<IntelFilters>(START)
  const set = (patch: Partial<IntelFilters>) => setF((cur) => ({ ...cur, ...patch }))
  const [client, setClient] = useState("")
  const [tg, setTg] = useState<Toggles>(NO_TOGGLES)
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
        setNames(j.clientNames ?? {})
        setReadOnly(!!j.readOnly)
        const list: Client[] = (c?.clients ?? []).filter((x: Client) => x.client_profile_id)
        setClients(list.sort((a, b) => (a.name || a.email || "").localeCompare(b.name || b.email || "")))
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e))
      }
    })()
    return () => { live = false }
  }, [reload])

  const optionCounts = useMemo(() => {
    const role = new Map<string, number>(), region = new Map<string, number>(), metro = new Map<string, number>(), industry = new Map<string, number>(), who = new Map<string, number>()
    const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1)
    for (const j of jobs ?? []) {
      for (const r of new Set(j.savedJobs.map((s) => s.role).filter((x): x is string => !!x))) bump(role, r)
      for (const r of new Set(j.savedJobs.flatMap((s) => s.regions))) bump(region, r)
      for (const m of new Set<string>([...j.savedJobs.flatMap((s) => s.metros), ...(j.metro ? [j.metro] : [])])) bump(metro, m)
      for (const t of j.industry) bump(industry, t)
      for (const c of j.clientIds) bump(who, c)
    }
    return { role, region, metro, industry, who }
  }, [jobs])
  const clientOptions = useMemo(() => [...optionCounts.who.keys()]
    .map((id) => ({ id, name: names[id] ?? "Former client", n: optionCounts.who.get(id) ?? 0 }))
    .sort((a, b) => a.name.localeCompare(b.name)), [optionCounts, names])

  // Every filter at once; `o` swaps one of them, for a pill's count.
  const passes = useCallback((j: IntelJobRow, o: Partial<Toggles> & { since?: SinceKey } = {}, now = Date.now()) => {
    const t = { ...tg, ...o }, k = squash(q)
    return (!k || j.search.includes(k)) && (!client || j.clientIds.includes(client)) &&
      t.closed === j.closed && (!t.multiClients || j.clients >= 2) && (!t.multiPostings || j.links.length >= 2) &&
      companyMatches(j, { ...f, since: o.since ?? f.since }, now)
  }, [tg, q, client, f])

  const rows = useMemo(() => {
    const now = Date.now()
    const hit = (jobs ?? []).filter((j) => passes(j, {}, now))
    const byTitle = (a: IntelJobRow, b: IntelJobRow) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
    if (sort === "az") return hit.sort(byTitle)
    if (sort === "clients") return hit.sort((a, b) => b.clients - a.clients || b.lastSaved.localeCompare(a.lastSaved))
    return hit.sort((a, b) => b.lastSaved.localeCompare(a.lastSaved) || byTitle(a, b))
  }, [jobs, passes, sort])
  const pillCounts = useMemo(() => {
    const now = Date.now(), all = jobs ?? []
    const n = (o: Partial<Toggles> & { since?: SinceKey }) => all.filter((j) => passes(j, o, now)).length
    return { d14: n({ since: "14" }), multiClients: n({ multiClients: true }), multiPostings: n({ multiPostings: true }), closed: n({ closed: true }) }
  }, [jobs, passes])
  useEffect(() => setShown(PAGE), [q, f, tg, client, sort])
  // anything other than the opening view (last 14 days, open postings, no client)
  const filtersOn = anyFilterOn({ ...f, since: "any" }) || f.since !== "14" || tg.closed || tg.multiClients || tg.multiPostings || !!client || !!q
  const reset = () => { setF(START); setTg(NO_TOGGLES); setClient(""); setQ("") }
  // A client's jobs: every one saved for them, Open only.
  const pickClient = (id: string) => { setClient(id); if (id) { set({ since: "any" }); setTg((t) => ({ ...t, closed: false })) } }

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
  const solidNavy = { ...btnPrimary, background: WRN.navy, color: "#FFFFFF", border: "none", cursor: readOnly ? "not-allowed" : "pointer", opacity: readOnly ? 0.55 : 1 }
  const closeButton = (j: IntelJobRow) => (
    <button type="button" style={btnSecondary} disabled={readOnly} title={offTitle} onClick={() => setClosed(j, !j.closed)}>{j.closed ? "Reopen" : "Mark closed"}</button>
  )
  const statusChip = (j: IntelJobRow) => j.closed
    ? <span style={chipMuted}><Dot color={WRN.muted} />Closed</span>
    : <span style={chipOk}><Dot color={WRN.teal} />Open</span>
  const pj = panel ? jobs?.find((x) => x.key === panel) ?? null : null
  const pd = pj ? details[pj.key] : undefined

  // rows under This week / Last week / Earlier when newest first
  const page = rows.slice(0, shown)
  const groups: { label: string; rows: IntelJobRow[] }[] = []
  if (sort === "latest") {
    const today = new Date()
    for (const j of page) {
      const label = weekBucket(j.lastSaved, today)
      if (groups.at(-1)?.label !== label) groups.push({ label, rows: [] })
      groups.at(-1)!.rows.push(j)
    }
  } else groups.push({ label: "", rows: page })

  const jobRow = (j: IntelJobRow) => {
    const link = safeUrl(j.links[0])
    const faces = j.clientIds.slice(0, MAX_FACES)
    return (
      <div key={j.key} className="ij-row" onClick={(e) => { if (!(e.target as HTMLElement).closest("a, button, select, input")) openPanel(j) }}>
        <span style={{ flex: "1 1 300px", minWidth: 0, display: "flex", flexDirection: "column", gap: 3 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="ij-title" onClick={() => openPanel(j)} title="Open the job's details">
              <b style={{ fontSize: TYPE.body }}>{j.title}</b>
            </button>
            {j.closed && <span style={chipMuted}><Dot color={WRN.muted} />Closed</span>}
          </span>
          <span style={{ fontSize: TYPE.secondary, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <a href={`/dashboard/coach/intel/${j.company.id}`} style={linkStyle}>{displayName(j.company.name)}</a>
            {j.industry.map((t) => <span key={t} style={chip}>{t}</span>)}
          </span>
        </span>
        <span style={{ width: 150, fontSize: TYPE.secondary }}>{j.city}</span>
        <span style={{ width: 128, display: "inline-flex", alignItems: "center", gap: 4 }} aria-label={`${j.clients} client${j.clients === 1 ? "" : "s"}`}>
          {faces.map((id) => <Avatar key={id} name={names[id] ?? "Former client"} />)}
          {j.byCoach && <span style={chipPeach}>Added by coach</span>}
          {j.clientIds.length > MAX_FACES && <span style={{ fontSize: TYPE.label, fontWeight: 800, color: WRN.muted }}>+{j.clientIds.length - MAX_FACES}</span>}
        </span>
        <span style={{ width: 96, whiteSpace: "nowrap", color: WRN.muted, fontSize: TYPE.secondary }}>{shortDate(j.lastSaved)}</span>
        <span style={{ width: 120, fontSize: TYPE.secondary, position: "relative" }}>
          {j.links.length > 1 ? (
            <button type="button" style={{ ...chipPeach, cursor: "pointer", font: "inherit", fontSize: TYPE.label, fontWeight: 700 }} aria-expanded={openLinks === j.key} onClick={() => setOpenLinks(openLinks === j.key ? null : j.key)}>
              {j.links.length} postings <span aria-hidden="true">▾</span>
            </button>
          ) : link ? <a href={link} target="_blank" rel="noopener noreferrer" style={linkStyle}>Posting ↗</a> : null}
          {openLinks === j.key && (
            <span style={{ ...card, position: "absolute", top: "100%", right: 0, zIndex: 5, padding: 10, boxShadow: T.SHADOW_POPUP, display: "flex", flexDirection: "column", gap: 6, minWidth: 240 }}>
              {j.links.map((u) => { const s = safeUrl(u); return s && <a key={u} href={s} target="_blank" rel="noopener noreferrer" style={linkStyle}>{host(u)} ↗</a> })}
            </span>
          )}
        </span>
      </div>
    )
  }

  return (
    <div style={frame}>
      <style>{`.ij-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 20px; padding: 12px 16px; cursor: pointer; }
        ${rowCss("ij-row")}
        .ij-title { background: none; border: none; padding: 0; cursor: pointer; font: inherit; color: ${WRN.navy}; text-align: left; }
        .ij-title:hover, .ij-title:focus-visible { color: ${WRN.blue}; text-decoration: underline; text-underline-offset: 3px; }`}</style>
      <BackToDashboard />
      <IntelHeader active="jobs" blurb="Every job a client saved, one row per job, newest first. Updated nightly."
        action={readOnly ? undefined : <button type="button" style={{ ...btnPrimary, background: WRN.navy, color: "#FFFFFF", border: "none", minHeight: 34, padding: "0 16px", fontSize: TYPE.secondary }} onClick={() => setAddOpen(true)}>+ Add</button>} />
      <AddPanel open={addOpen} onClose={() => setAddOpen(false)} onAdded={(a) => { setAddOpen(false); setNote({ text: a.note, href: a.href }); setReload((n) => n + 1) }} />

      <IntelCard icon={<IconFilter />} title="Filters" color={WRN.blue}
        headerRight={filtersOn ? <button type="button" style={{ ...btnSecondary, minHeight: 32, padding: "0 12px", fontSize: TYPE.secondary }} onClick={reset}>Reset</button> : undefined}>
        <div role="group" aria-label="Quick filters" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
          <QuickPill label="Last 14 days" n={pillCounts.d14} color={WRN.blue} on={f.since === "14"} onClick={() => set({ since: f.since === "14" ? "any" : "14" })} />
          <QuickPill label="2+ clients" n={pillCounts.multiClients} color={WRN.teal} on={tg.multiClients} onClick={() => setTg((t) => ({ ...t, multiClients: !t.multiClients }))} />
          <QuickPill label="2+ postings" n={pillCounts.multiPostings} color={WRN.orange} on={tg.multiPostings} onClick={() => setTg((t) => ({ ...t, multiPostings: !t.multiPostings }))} />
          <QuickPill label="Closed" n={pillCounts.closed} color="#8A94A3" on={tg.closed} onClick={() => setTg((t) => ({ ...t, closed: !t.closed }))} />
        </div>
        <label style={{ ...blueLabel, display: "flex", flexDirection: "column", gap: 6 }}>
          Search jobs
          <input style={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Job title or company, e.g. Brand Marketing, Deloitte" autoFocus />
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12, marginTop: 14, alignItems: "end" }}>
          <Pick label="Client" value={client} onChange={pickClient} all="Any client"
            options={clientOptions.map((c) => ({ value: c.id, label: `${c.name} (${c.n})` }))} />
          <Pick label="Role" value={f.role} onChange={(role) => set({ role })} all="Any role"
            options={[...ROLE_TAG_NAMES].sort().map((r) => ({ value: r, label: `${r} (${optionCounts.role.get(r) ?? 0})` }))} />
          <Pick label="Industry" value={f.industry} onChange={(industry) => set({ industry })} all="Any industry"
            options={[...INDUSTRY_TAGS].sort().map((t) => ({ value: t, label: `${t} (${optionCounts.industry.get(t) ?? 0})` }))} />
          <Pick label="Region" value={f.region} onChange={(region) => set({ region })} all="Any region"
            options={REGIONS.map((r) => ({ value: r, label: `${r} (${optionCounts.region.get(r) ?? 0})` }))} />
          <Pick label="Metro" value={f.metro} onChange={(metro) => set({ metro })} all="Any metro"
            options={METROS.map((m) => ({ value: m, label: `${m} (${optionCounts.metro.get(m) ?? 0})` }))} />
          <label style={{ display: "flex", alignItems: "center", gap: 8, height: 44, cursor: "pointer", fontWeight: 700 }}>
            <input type="checkbox" checked={f.hasContacts} onChange={(e) => set({ hasContacts: e.target.checked })} style={{ width: 18, height: 18, accentColor: WRN.blue }} />
            Has contacts
          </label>
        </div>
        {(f.role || f.region || f.metro) && (
          <div style={{ ...callout, marginTop: 14, padding: "8px 14px", fontSize: TYPE.secondary }}>Role, region, metro and the time range must all hold on the same save.</div>
        )}
      </IntelCard>

      {readOnly && (
        <div role="note" style={{ ...callout, padding: "10px 16px", borderLeft: `4px solid ${WRN.orange}` }}>
          <b>Read-only preview of live data.</b> Mark closed and Add to client are turned off here, and nothing on this page can change data.
        </div>
      )}
      {note && (
        <div role="status" style={{ ...callout, padding: "10px 16px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <span style={{ flex: 1 }}>{note.text}</span>
          {note.undo && <button type="button" style={btnSecondary} onClick={() => { note.undo!(); setNote(null) }}>Undo</button>}
          {note.href && <a href={note.href} style={linkStyle}>Open</a>}
          <button type="button" style={{ background: "none", border: "none", padding: 0, cursor: "pointer", font: "inherit", color: WRN.muted }} onClick={() => setNote(null)} aria-label="Dismiss">✕</button>
        </div>
      )}
      {error && <div style={{ ...card, padding: 16, color: T.ERROR, background: T.ERROR_BG }}>Could not load Intel Jobs: {error}</div>}

      <IntelCard icon={<IconBriefcase />} title={client ? `Jobs saved for ${names[client] ?? "this client"}` : tg.closed ? "Closed jobs" : "Jobs"} color={WRN.orange}
        count={jobs ? rows.length : undefined} allowOverflow
        headerRight={<>
          <RangeSwitch value={f.since} onChange={(since) => set({ since })} />
          <select style={{ ...selectDark, height: 34, width: "auto", fontSize: TYPE.secondary }} value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
            <option style={selectDarkOption} value="latest">Last saved</option>
            <option style={selectDarkOption} value="clients">Most clients</option>
            <option style={selectDarkOption} value="az">A to Z</option>
          </select>
        </>}>
        {!jobs && !error && <div style={{ color: WRN.muted }}>Loading jobs…</div>}
        {jobs && rows.length === 0 && (
          <div style={{ color: WRN.muted }}>No job matches. {f.since !== "any" ? "Try All in the time range." : "Try fewer filters."}</div>
        )}
        {groups.map((g) => (
          <div key={g.label || "all"}>
            {g.label && <div style={{ ...blueLabel, color: WRN.muted, padding: "14px 16px 6px" }}>{g.label}</div>}
            <div style={{ border: `1px solid ${WRN.line}`, borderRadius: 18 }}>{g.rows.map(jobRow)}</div>
          </div>
        ))}
        {rows.length > shown && <div style={{ display: "flex", justifyContent: "center", marginTop: 14 }}><button type="button" style={btnSecondary} onClick={() => setShown((n) => n + PAGE)}>Show {PAGE} more</button></div>}
      </IntelCard>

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
            <PanelField label={pj.clients ? `Saved by ${pj.clients} client${pj.clients === 1 ? "" : "s"}${pj.byCoach ? ", added by coach" : ""}` : "Added by coach"}>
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
