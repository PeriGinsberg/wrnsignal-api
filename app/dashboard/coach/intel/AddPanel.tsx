"use client"

// Intel "Add without a client": the Add panel on the Companies and Jobs tabs.
// A coach adds a job, a company or a contact straight into Intel, kept for
// future clients. Data: POST /api/coach/intel/add (lib/intel/add.ts).
//   Job: paste the posting's link; it is read by /api/parse-job-url (the Source
//     a Job fetch, run against no client); a site that can't be read gets the
//     same open-and-paste popup (../PostingPaste.tsx). The coach confirms the
//     company, title and location before saving. The posting text is kept for
//     tagging.
//   Company: looked up first, the way the nightly sync matches names; a match
//     offers "Use existing" or "Create anyway".
//   Contact: company required; a contact already in Intel (same LinkedIn, or
//     same name at the company) is shown instead of added twice.

import { useEffect, useState, type CSSProperties, type ReactNode } from "react"
import { btnPrimary, btnSecondary, fieldWrap, input, selectDark, selectDarkOption } from "../../../../lib/dashboard-theme"
import { TYPE } from "../../../../lib/theme/surfaces"
import { authFetch } from "../_tasks/taskClient"
import { SlideInPanel } from "../../../../components/ui/SlideInPanel"
import { BlockedPostingPopup, PastePostingBox } from "../PostingPaste"
import { METROS } from "../../../../lib/intel/regions"
import { displayName } from "../../../../lib/intel/view"
import type { CompanyMatch, ExistingContact } from "../../../../lib/intel/add"
import { blueLabel, callout, linkStyle, WRN } from "./ui"

type Kind = "job" | "company" | "contact"
export type Added = { note: string; href?: string }

const solidNavy = (on: boolean): CSSProperties => ({ ...btnPrimary, background: WRN.navy, color: "#FFFFFF", border: "none", width: "100%", opacity: on ? 1 : 0.55, cursor: on ? "pointer" : "not-allowed" })
const companyHref = (id: string) => `/dashboard/coach/intel/${id}`
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

async function post<T = unknown>(body: Record<string, unknown>): Promise<T> {
  const r = await authFetch("/api/coach/intel/add", { method: "POST", body: JSON.stringify(body) })
  const j = await r.json().catch(() => null)
  if (!r.ok || !j?.ok) throw new Error(j?.error || `HTTP ${r.status}`)
  return j
}

export function AddPanel({ open, onClose, onAdded }: { open: boolean; onClose: () => void; onAdded: (a: Added) => void }) {
  const [kind, setKind] = useState<Kind | null>(null)
  const close = () => { setKind(null); onClose() }
  const done = (a: Added) => { setKind(null); onAdded(a) }
  const title = kind === "job" ? "Add a job" : kind === "company" ? "Add a company" : kind === "contact" ? "Add a contact" : "Add to Intel"
  return (
    <SlideInPanel open={open} onClose={close} title={title}>
      {open && (
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "16px 24px 24px", display: "grid", gridAutoRows: "max-content", gap: 16, color: WRN.navy }}>
          {!kind && (
            <>
              <p style={{ margin: 0, fontSize: TYPE.secondary }}>Saved in Intel with no client attached, for future clients.</p>
              {([["job", "Job", "Paste a posting's link"], ["company", "Company", "A company we don't have yet"], ["contact", "Contact", "Someone at a company in Intel"]] as const).map(([k, label, hint]) => (
                <button key={k} type="button" onClick={() => setKind(k)}
                  style={{ ...btnSecondary, display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 2, padding: "12px 16px", textAlign: "left", height: "auto" }}>
                  <b style={{ fontSize: TYPE.body }}>{label}</b>
                  <span style={{ fontSize: TYPE.secondary, color: WRN.muted, fontWeight: 600 }}>{hint}</span>
                </button>
              ))}
            </>
          )}
          {kind && <button type="button" style={{ ...linkStyle, background: "none", border: "none", padding: 0, cursor: "pointer", justifySelf: "start", font: "inherit", fontSize: TYPE.secondary }} onClick={() => setKind(null)}>‹ Choose something else</button>}
          {kind === "job" && <JobForm onDone={done} />}
          {kind === "company" && <CompanyForm onDone={done} />}
          {kind === "contact" && <ContactForm onDone={done} />}
        </div>
      )}
    </SlideInPanel>
  )
}

// ── shared bits ───────────────────────────────────────────────────────────────
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label style={fieldWrap}><span style={blueLabel}>{label}</span>{children}</label>
}
function Err({ text }: { text: string | null }) {
  return text ? <div role="alert" style={{ color: "#C0322F", fontSize: TYPE.secondary }}>{text}</div> : null
}
function MetroPick({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Metro">
      <select style={selectDark} value={value} onChange={(e) => onChange(e.target.value)}>
        <option style={selectDarkOption} value="">No metro</option>
        {METROS.map((m) => <option key={m} style={selectDarkOption} value={m}>{m}</option>)}
      </select>
    </Field>
  )
}

/** Existing companies a name matched: "Use" each, or create a new one anyway. */
function Matches({ name, matches, useLabel, onUse, onCreate, busy }: {
  name: string; matches: CompanyMatch[]; useLabel: string; onUse: (m: CompanyMatch) => void; onCreate: () => void; busy: boolean
}) {
  return (
    <div role="alert" style={{ ...callout, overflow: "visible", padding: 14, borderLeft: `4px solid ${WRN.orange}`, display: "grid", gap: 10 }}>
      <b>&ldquo;{name}&rdquo; looks like {matches.length === 1 ? "a company" : "companies"} already in Intel.</b>
      {matches.map((m) => (
        <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <a href={companyHref(m.id)} target="_blank" rel="noopener" style={linkStyle}>{displayName(m.name)}</a>
            {m.domain && <span style={{ color: WRN.muted, fontSize: TYPE.secondary }}> · {m.domain}</span>}
          </span>
          <button type="button" style={{ ...btnSecondary, minHeight: 32, padding: "0 12px", fontSize: TYPE.secondary }} onClick={() => onUse(m)}>{useLabel}</button>
        </div>
      ))}
      <button type="button" style={{ ...btnSecondary, justifySelf: "start", minHeight: 32, padding: "0 12px", fontSize: TYPE.secondary }} disabled={busy} onClick={onCreate}>Create anyway</button>
    </div>
  )
}

/** Name, website and metro for a new company; saved with the lookup first unless `force`. */
function NewCompanyFields({ name, setName, domain, setDomain, metro, setMetro }: {
  name: string; setName: (v: string) => void; domain: string; setDomain: (v: string) => void; metro: string; setMetro: (v: string) => void
}) {
  return (
    <>
      <Field label="Company name"><input style={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Acme Rockets" /></Field>
      <Field label="Website or domain"><input style={input} value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="e.g. acme.com" /></Field>
      <MetroPick value={metro} onChange={setMetro} />
      <span style={{ fontSize: TYPE.secondary, color: WRN.muted }}>Industry is tagged overnight.</span>
    </>
  )
}

/**
 * The company for a contact or a job: find one in Intel by name, or create it.
 * `seed`: a name to look up at once (the company read from a job posting).
 */
function CompanyPicker({ value, onChange, seed }: { value: CompanyMatch | null; onChange: (c: CompanyMatch | null) => void; seed?: string }) {
  const [name, setName] = useState(seed ?? "")
  const [matches, setMatches] = useState<CompanyMatch[] | null>(null)
  const [creating, setCreating] = useState(false)
  const [domain, setDomain] = useState(""), [metro, setMetro] = useState("")
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)

  async function find(n = name) {
    if (!n.trim()) return
    setBusy(true); setErr(null); setCreating(false)
    try { setMatches((await post<{ matches: CompanyMatch[] }>({ kind: "lookup", name: n })).matches) }
    catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  useEffect(() => { if (seed?.trim()) { setName(seed); void find(seed) } }, [seed]) // eslint-disable-line react-hooks/exhaustive-deps

  async function create() {
    setBusy(true); setErr(null)
    try { onChange((await post<{ company: CompanyMatch }>({ kind: "company", name, domain, metro, force: true })).company) }
    catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }

  if (value) return (
    <Field label="Company">
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <a href={companyHref(value.id)} target="_blank" rel="noopener" style={{ ...linkStyle, flex: 1 }}>{displayName(value.name)}</a>
        <button type="button" style={{ ...btnSecondary, minHeight: 32, padding: "0 12px", fontSize: TYPE.secondary }} onClick={() => { onChange(null); setMatches(null) }}>Change</button>
      </div>
    </Field>
  )
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <Field label="Company">
        <div style={{ display: "flex", gap: 8 }}>
          <input style={{ ...input, flex: 1 }} value={name} onChange={(e) => { setName(e.target.value); setMatches(null); setCreating(false) }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void find() } }} placeholder="Type the company name" />
          <button type="button" style={{ ...btnSecondary, minHeight: 40, padding: "0 14px" }} disabled={busy || !name.trim()} onClick={() => find()}>{busy && !creating ? "Finding…" : "Find"}</button>
        </div>
      </Field>
      {matches && !creating && (matches.length
        ? <Matches name={name} matches={matches} useLabel="Use this" onUse={onChange} onCreate={() => setCreating(true)} busy={busy} />
        : <div style={{ ...callout, padding: 12, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{ flex: 1 }}>No company called &ldquo;{name}&rdquo; in Intel yet.</span>
            <button type="button" style={{ ...btnSecondary, minHeight: 32, padding: "0 12px", fontSize: TYPE.secondary }} onClick={() => setCreating(true)}>Create it</button>
          </div>)}
      {creating && (
        <div style={{ display: "grid", gap: 12, padding: 14, border: `1px solid ${WRN.line}`, borderRadius: 14 }}>
          <NewCompanyFields name={name} setName={setName} domain={domain} setDomain={setDomain} metro={metro} setMetro={setMetro} />
          <button type="button" style={solidNavy(!busy && !!name.trim())} disabled={busy || !name.trim()} onClick={create}>{busy ? "Creating…" : "Create company"}</button>
        </div>
      )}
      <Err text={err} />
    </div>
  )
}

// ── company ───────────────────────────────────────────────────────────────────
function CompanyForm({ onDone }: { onDone: (a: Added) => void }) {
  const [name, setName] = useState(""), [domain, setDomain] = useState(""), [metro, setMetro] = useState("")
  const [matches, setMatches] = useState<CompanyMatch[] | null>(null)
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)

  async function save(force: boolean) {
    setBusy(true); setErr(null)
    try {
      const j = await post<{ status: string; matches?: CompanyMatch[]; company?: CompanyMatch }>({ kind: "company", name, domain, metro, force })
      if (j.status === "matches") { setMatches(j.matches!); return }
      onDone({ note: `${j.company!.name} added to Intel.`, href: companyHref(j.company!.id) })
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <>
      <NewCompanyFields name={name} setName={(v) => { setName(v); setMatches(null) }} domain={domain} setDomain={setDomain} metro={metro} setMetro={setMetro} />
      {matches
        ? <Matches name={name} matches={matches} useLabel="Use existing" busy={busy} onCreate={() => save(true)}
            onUse={(m) => onDone({ note: `${displayName(m.name)} is already in Intel.`, href: companyHref(m.id) })} />
        : <button type="button" style={solidNavy(!busy && !!name.trim())} disabled={busy || !name.trim()} onClick={() => save(false)}>{busy ? "Saving…" : "Save company"}</button>}
      <Err text={err} />
    </>
  )
}

// ── contact ───────────────────────────────────────────────────────────────────
function ContactForm({ onDone }: { onDone: (a: Added) => void }) {
  const [company, setCompany] = useState<CompanyMatch | null>(null)
  const [first, setFirst] = useState(""), [last, setLast] = useState(""), [title, setTitle] = useState("")
  const [email, setEmail] = useState(""), [linkedin, setLinkedin] = useState("")
  const [exists, setExists] = useState<(ExistingContact & { company: string | null }) | null>(null)
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)
  const ready = !!company && !!first.trim() && !!last.trim() && !busy

  async function save() {
    if (!company) return
    setBusy(true); setErr(null); setExists(null)
    try {
      const j = await post<{ status: string; id?: string; contact?: ExistingContact & { company: string | null } }>({
        kind: "contact", companyId: company.id, first_name: first, last_name: last, title, email, linkedin_url: linkedin })
      if (j.status === "exists") { setExists(j.contact!); return }
      onDone({ note: `${first.trim()} ${last.trim()} added to ${displayName(company.name)}.`, href: companyHref(company.id) })
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const clear = () => setExists(null)
  return (
    <>
      <CompanyPicker value={company} onChange={(c) => { setCompany(c); clear() }} />
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <Field label="First name"><input style={input} value={first} onChange={(e) => { setFirst(e.target.value); clear() }} /></Field>
        <Field label="Last name"><input style={input} value={last} onChange={(e) => { setLast(e.target.value); clear() }} /></Field>
      </div>
      <Field label="Title"><input style={input} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="Email"><input style={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="LinkedIn"><input style={input} value={linkedin} onChange={(e) => { setLinkedin(e.target.value); clear() }} placeholder="https://www.linkedin.com/in/…" /></Field>
      {exists ? (
        <div role="alert" style={{ ...callout, overflow: "visible", padding: 14, borderLeft: `4px solid ${WRN.orange}`, display: "grid", gap: 8 }}>
          <b>Already in Intel: {exists.first_name} {exists.last_name}</b>
          <span style={{ fontSize: TYPE.secondary }}>{[exists.title, exists.company && displayName(exists.company)].filter(Boolean).join(" at ") || "No title or company"}</span>
          {exists.company_id && <a href={companyHref(exists.company_id)} style={linkStyle}>Open {exists.company ? displayName(exists.company) : "the company"}</a>}
        </div>
      ) : (
        <button type="button" style={solidNavy(ready)} disabled={!ready} onClick={save}>{busy ? "Saving…" : "Save contact"}</button>
      )}
      <Err text={err} />
    </>
  )
}

// ── job ───────────────────────────────────────────────────────────────────────
type Parsed = { jobTitle?: string; companyName?: string; jobDescription?: string; location?: string | null; error?: string; suggestion?: string }

function JobForm({ onDone }: { onDone: (a: Added) => void }) {
  const [url, setUrl] = useState("")
  const [fetching, setFetching] = useState(false)
  const [read, setRead] = useState(false) // the posting was read or pasted: show the fields to confirm
  const [popup, setPopup] = useState(false), [pasteBox, setPasteBox] = useState(false), [paste, setPaste] = useState("")
  const [title, setTitle] = useState(""), [location, setLocation] = useState(""), [description, setDescription] = useState("")
  const [seed, setSeed] = useState<string | undefined>(undefined)
  const [company, setCompany] = useState<CompanyMatch | null>(null)
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null)

  const fill = (j: Parsed) => {
    if (j.jobTitle) setTitle(j.jobTitle)
    if (j.location) setLocation(j.location)
    if (j.jobDescription) setDescription(j.jobDescription)
    if (j.companyName) { setCompany(null); setSeed(j.companyName) }
    setRead(true)
  }

  async function fetchUrl() {
    if (!url.trim()) return
    setFetching(true); setErr(null); setPopup(false); setPasteBox(false)
    try {
      const r = await authFetch("/api/parse-job-url", { method: "POST", body: JSON.stringify({ url: url.trim() }) })
      const j: Parsed = await r.json().catch(() => ({}))
      if (r.ok) {
        fill(j)
        if (!j.jobDescription) { setPopup(true); setPasteBox(true); setPaste("") }
      } else if (j.suggestion === "paste_text") {
        setPopup(true); setPasteBox(true); setPaste("")
      } else {
        setErr(j.error || "Could not read this link. Paste the posting instead.")
        setPasteBox(true)
      }
    } catch {
      setErr("Network error reading the link. Try again, or paste the posting.")
    } finally { setFetching(false) }
  }

  async function parsePaste() {
    if (paste.trim().length < 50) { setErr("Please paste more content: select the full job page, not just the title."); return }
    setFetching(true); setErr(null)
    try {
      const r = await authFetch("/api/parse-job-text", { method: "POST", body: JSON.stringify({ text: paste.trim() }) })
      const j: Parsed = await r.json().catch(() => ({}))
      if (!r.ok) { setErr(j.error || "Could not read the pasted text. Paste more of the page, or fill the fields in."); return }
      if (!j.jobTitle && !j.companyName && !j.jobDescription) { setErr("Could not find the job in the pasted text. Paste the whole page, or fill the fields in."); return }
      fill(j); setPasteBox(false); setPaste("")
    } catch {
      setErr("Network error. Try again, or fill the fields in.")
    } finally { setFetching(false) }
  }

  async function save() {
    if (!company) return
    setBusy(true); setErr(null)
    try {
      await post({ kind: "job", companyId: company.id, title, url, location, description })
      onDone({ note: `${title.trim()} at ${displayName(company.name)} added to Intel.`, href: companyHref(company.id) })
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const ready = !!company && !!title.trim() && !!url.trim() && !busy

  return (
    <>
      <Field label="Posting link">
        <div style={{ display: "flex", gap: 8 }}>
          <input style={{ ...input, flex: 1 }} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Paste job posting URL..."
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void fetchUrl() } }} />
          <button type="button" style={{ ...btnSecondary, minHeight: 40, padding: "0 14px" }} disabled={fetching || !url.trim()} onClick={fetchUrl}>{fetching && !pasteBox ? "Reading…" : "Fetch"}</button>
        </div>
      </Field>
      {popup && <BlockedPostingPopup url={url} onClose={() => setPopup(false)} />}
      {pasteBox && !popup && <PastePostingBox text={paste} onText={setPaste} busy={fetching} onParse={parsePaste} />}
      {!read && !pasteBox && (
        <button type="button" style={{ ...linkStyle, background: "none", border: "none", padding: 0, cursor: "pointer", justifySelf: "start", font: "inherit", fontSize: TYPE.secondary }}
          onClick={() => setRead(true)}>Fill it in by hand</button>
      )}
      {read && (
        <>
          <CompanyPicker value={company} onChange={setCompany} seed={seed} />
          <Field label="Job title"><input style={input} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Location"><input style={input} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. New York, NY or Remote" /></Field>
          <span style={{ fontSize: TYPE.secondary, color: WRN.muted }}>
            {description ? `Posting text read (${description.length.toLocaleString()} characters). It is kept for tagging.` : "No posting text yet. Tagging will go by the title only."}
          </span>
          <button type="button" style={solidNavy(ready)} disabled={!ready} onClick={save}>{busy ? "Saving…" : "Save job"}</button>
        </>
      )}
      <Err text={err} />
    </>
  )
}
