"use client"

// Company Intel: one company, read-only, in the order of the decisions doc
// (docs/intel-database-decisions.md, "Company page"): header, Jobs we have
// proof of, Contacts. Programs and the one-line description come later: nothing
// stores them yet. Data: app/api/coach/intel/companies/[companyId].
//
// Jobs are listed one row per saved job while role tags are empty (nothing
// tags them yet: "Hires for" is a parked item). Once evidence carries a role
// tag, group them by role here (lib/intel/view.ts groupRoles).

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { useParams, useRouter } from "next/navigation"
import { T, btnPrimary, btnSecondary, card } from "../../../../../lib/dashboard-theme"
import { TYPE } from "../../../../../lib/theme/surfaces"
import { authFetch } from "../../_tasks/taskClient"
import { SlideInPanel } from "../../../../../components/ui/SlideInPanel"
import { boardUrl, displayName, giveStatus, GIVE_LIMIT, GIVE_WINDOW_DAYS, mergeJobs, safeUrl, shortDate, topLocations, verifyState, websiteUrl } from "../../../../../lib/intel/view"
import { EmailIcon } from "../../../../../components/icons"
import type { IntelCompanyPage } from "../../../../api/coach/intel/companies/[companyId]/route"
import { PushPanel, type PushTarget } from "./PushPanel"
import { blueLabel, callout, chip, chipOk, chipPeach, CollapsibleSection, Dot, IconUsers, fmtDate, frame, linkStyle, LinkedInIcon, sectionLabel, WRN } from "../ui"

const smallBtn = { ...btnSecondary, minHeight: 30, padding: "0 12px", fontSize: TYPE.secondary }
const TOP_JOBS = 10
const TOP_LOCATIONS = 3
type Contact = IntelCompanyPage["contacts"][number]
const NOT_TAGGED = <span style={{ color: WRN.muted }}>Not tagged yet</span>
// No job description was saved anywhere, so its tags come from the title alone.
const TITLE_ONLY = <span style={chipPeach} title="No job description was saved, so this job was tagged from its title alone">Title only</span>

export default function CompanyIntelCompanyPage() {
  const params = useParams()
  const router = useRouter()
  const companyId = params.companyId as string
  const [data, setData] = useState<IntelCompanyPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [allJobs, setAllJobs] = useState(false)
  const [showSpellings, setShowSpellings] = useState(false)
  const [jobsOpen, setJobsOpen] = useState(false)
  const [contact, setContact] = useState<Contact | null>(null)
  const closeJobs = useCallback(() => setJobsOpen(false), [])
  const closeContact = useCallback(() => setContact(null), [])
  // Networking push: the contact or company being pushed, and what happened.
  const [push, setPush] = useState<PushTarget | null>(null)
  const closePush = useCallback(() => setPush(null), [])
  const [pushNote, setPushNote] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let live = true
    if (!reload) setData(null)
    setError(null)
    ;(async () => {
      try {
        const res = await authFetch(`/api/coach/intel/companies/${companyId}`)
        const j = await res.json().catch(() => null)
        if (!live) return
        if (res.status === 403) { setError("Company Intel is not open to this account."); return }
        if (!res.ok || !j?.ok) { setError(j?.error ?? `HTTP ${res.status}`); return }
        if (j.mergedInto) { router.replace(`/dashboard/coach/intel/${j.mergedInto}`); return }
        setData(j)
      } catch (e: any) {
        if (live) setError(e?.message ?? String(e))
      }
    })()
    return () => { live = false }
  }, [companyId, router, reload])

  const locations = useMemo(() => topLocations(data?.evidence ?? []), [data])
  // No job at this company has a location: drop the column rather than a
  // column of "Not given".
  const anyLocation = locations.length > 0
  const jobCols = anyLocation ? "minmax(220px, 3fr) minmax(140px, 2fr) 110px" : "minmax(220px, 1fr) 110px"
  // Several clients saving the same posting is one row with "N clients".
  const jobs = useMemo(() => mergeJobs(data?.evidence ?? []), [data])
  // Role and Verified only when at least one contact has one.
  const anyRole = !!data?.contacts.some((c) => c.role_tag)
  const anyVerified = !!data?.contacts.some((c) => c.verified_at)
  const contactHead = ["Name", ...(anyRole ? ["Role"] : []), ...(anyVerified ? ["Verified"] : []), "Given to", "Status", ""]
  const contactCols = ["minmax(200px, 2fr)", ...(anyRole ? ["130px"] : []), ...(anyVerified ? ["130px"] : []), "minmax(160px, 2fr)", "150px", "140px"].join(" ")

  const back = <a href="/dashboard/coach/intel" style={{ ...linkStyle, fontSize: TYPE.secondary }}><span aria-hidden="true">←</span> Intel: Companies</a>
  if (error) return <div style={frame}>{back}<div style={{ ...card, padding: 16, color: T.ERROR, background: T.ERROR_BG }}>Could not load this company: {error}</div></div>
  if (!data) return <div style={frame}>{back}<div style={{ color: WRN.muted }}>Loading…</div></div>

  const { company, spellings, evidence, contacts } = data
  const contactLi = safeUrl(contact?.linkedin_url)
  const site = websiteUrl(company.domain)
  const board = boardUrl(company.board_source, company.board_slug)
  const now = Date.now()
  const ext = (href: string, text: string) => <a href={href} target="_blank" rel="noopener noreferrer" style={linkStyle}>{text}</a>
  // One line under the name: only the facts we have.
  const facts: ReactNode[] = [
    company.byCoach && <span style={chipPeach}>Added by coach</span>,
    ...company.industry.map((t) => <span style={chip}>{t}</span>),
    company.metro && <span style={{ color: WRN.navy }}>{company.metro}</span>,
    locations.length > 0 && (
      <span title={locations.length > TOP_LOCATIONS ? locations.map((l) => l.location).join("; ") : undefined} style={{ color: WRN.navy }}>
        {locations.slice(0, TOP_LOCATIONS).map((l) => l.location).join("; ")}
        {locations.length > TOP_LOCATIONS && <span style={{ color: WRN.muted }}> +{locations.length - TOP_LOCATIONS} more</span>}
      </span>
    ),
    site && ext(site, company.domain!),
    board && ext(board, "Job board"),
  ].filter(Boolean)

  return (
    <div style={frame}>
      {back}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span style={sectionLabel}>Company</span>
        <h1 style={{ fontSize: TYPE.title, fontWeight: 950, letterSpacing: -0.5, margin: 0, color: WRN.navy }}>{displayName(company.name)}</h1>
        {facts.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 10px", fontSize: TYPE.secondary, color: WRN.muted }}>
            {facts.map((f, i) => <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>{i > 0 && <span aria-hidden="true">·</span>}{f}</span>)}
          </div>
        )}
        <div style={{ marginTop: 6 }}>
          <button type="button" style={smallBtn} onClick={() => setPush({ kind: "company", id: company.id, name: displayName(company.name) })}>Push company</button>
        </div>
        {spellings.length > 0 && (
          <div style={{ fontSize: TYPE.label }}>
            <button type="button" onClick={() => setShowSpellings((v) => !v)} aria-expanded={showSpellings}
              style={{ ...linkStyle, background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", fontSize: "inherit" }}>
              {showSpellings ? "Hide other spellings" : `Other spellings (${spellings.length})`}
            </button>
            {showSpellings && <div style={{ color: WRN.muted, marginTop: 4 }}>{spellings.join(" · ")}</div>}
          </div>
        )}
      </div>

      {pushNote && (
        <div role="status" style={{ ...callout, padding: "10px 16px", display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ flex: 1 }}>{pushNote}</span>
          <button type="button" style={{ background: "none", border: "none", padding: 0, cursor: "pointer", font: "inherit", color: WRN.muted }} onClick={() => setPushNote(null)} aria-label="Dismiss">✕</button>
        </div>
      )}

      <div>
        <CollapsibleSection
          title="Jobs we have proof of"
          count={evidence.length ? `${evidence.length} saved ${evidence.length === 1 ? "job" : "jobs"}` : undefined}
          extra={evidence.length ? <button type="button" style={{ ...btnSecondary, minHeight: 30, padding: "0 12px", fontSize: TYPE.secondary }} onClick={() => setJobsOpen(true)}>Who saved them</button> : undefined}
        >
          {evidence.length === 0 ? (
            <div style={{ color: WRN.muted }}>No saved jobs yet. This company is on a networking board only.</div>
          ) : (
            <>
              <Table head={anyLocation ? ["Job", "Location", "Saved"] : ["Job", "Saved"]} cols={jobCols}>
                {(allJobs ? jobs : jobs.slice(0, TOP_JOBS)).map((e) => (
                  <Row key={e.id} cols={jobCols}>
                    <span>
                      <b>{e.job_title || "Untitled job"}</b>
                      {e.clients > 1 && <span style={{ color: WRN.muted }}> · {e.clients} clients</span>}
                      {e.title_only && <> {TITLE_ONLY}</>}
                    </span>
                    {anyLocation && <span style={{ color: e.location ? WRN.navy : WRN.muted }}>{e.location || "Not given"}</span>}
                    <span style={{ color: WRN.muted, whiteSpace: "nowrap" }}>{shortDate(e.saved_at, now)}</span>
                  </Row>
                ))}
              </Table>
              {jobs.length > TOP_JOBS && (
                <button type="button" style={{ ...btnSecondary, marginTop: 12 }} onClick={() => setAllJobs((v) => !v)}>
                  {allJobs ? `Show the latest ${TOP_JOBS}` : `Show all ${jobs.length} jobs`}
                </button>
              )}
            </>
          )}
        </CollapsibleSection>
      </div>

      <div>
        {/* The name opens the contact panel: underlined like a link so it reads as one. */}
        <style>{`.ci-contact-name { color: ${WRN.blue}; font: inherit; font-weight: 700; background: none; border: none; padding: 2px 4px; margin: -2px -4px; border-radius: 6px; cursor: pointer; text-align: left;
          text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 3px; overflow-wrap: anywhere; }
          .ci-contact-name:hover { background: ${WRN.pale}; text-decoration-thickness: 2px; }
          .ci-contact-name:focus-visible { outline: 2px solid ${WRN.blue}; outline-offset: 2px; }`}</style>
        <CollapsibleSection title="Contacts" icon={<IconUsers />} color={WRN.blue} count={contacts.length ? String(contacts.length) : undefined}>
          {contacts.length === 0 ? (
            <div style={{ color: WRN.muted }}>No shared contacts at this company yet.</div>
          ) : (
            <Table head={contactHead} cols={contactCols}>
              {contacts.map((c) => {
                const st = giveStatus(c.gives.map((g) => g.given_at), now)
                const v = verifyState(c.verified_at, now)
                const li = safeUrl(c.linkedin_url)
                const name = `${c.first_name} ${c.last_name}`
                return (
                  <Row key={c.id} cols={contactCols}>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <button type="button" className="ci-contact-name" onClick={() => setContact(c)} title={`Open ${name}'s details`}>
                          {name}<span aria-hidden="true" style={{ marginLeft: 4 }}>›</span>
                        </button>
                        {li && <a href={li} target="_blank" rel="noopener noreferrer" aria-label={`${name} on LinkedIn`} title="LinkedIn" style={{ display: "inline-flex" }}><LinkedInIcon size={18} /></a>}
                        {c.email && <a href={`mailto:${c.email}`} aria-label={`Email ${name}`} title={c.email} style={{ display: "inline-flex" }}><EmailIcon size={20} /></a>}
                      </span>
                      {c.title && <div style={{ color: WRN.muted, fontSize: TYPE.label }}>{c.title}</div>}
                    </span>
                    {anyRole && <span>{c.role_tag ? <span style={chip}>{c.role_tag}</span> : NOT_TAGGED}</span>}
                    {anyVerified && <span>{v === "never" ? <span style={{ color: WRN.muted }}>Not verified</span> : v === "stale" ? <span style={chipPeach}>Re-verify</span> : fmtDate(c.verified_at!)}</span>}
                    <span style={{ minWidth: 0 }}>{c.gives.length ? c.gives.map((g) => g.client).join(", ") : <span style={{ color: WRN.muted }}>Nobody yet</span>}</span>
                    <span>{st.atLimit ? <span style={chipPeach} title={`Given to ${GIVE_LIMIT} clients in ${GIVE_WINDOW_DAYS} days`}>At limit until {fmtDate(st.freeOn!)}</span> : <span style={chipOk}><Dot color={WRN.teal} />Available</span>}</span>
                    <span><button type="button" style={smallBtn} onClick={() => setPush({ kind: "contact", id: c.id, name, company: displayName(company.name) })}>Push to client</button></span>
                  </Row>
                )
              })}
            </Table>
          )}
        </CollapsibleSection>
      </div>

      <PushPanel target={push} onClose={closePush} onPushed={(note) => { setPush(null); setContact(null); setPushNote(note); setReload((n) => n + 1) }} />

      <SlideInPanel open={jobsOpen} onClose={closeJobs} title={`Every saved job (${evidence.length})`}>
        <div style={{ flex: 1, overflowY: "auto", padding: "8px 24px 24px" }}>
          {evidence.map((e) => (
            <div key={e.id} style={{ padding: "10px 0", borderBottom: `1px solid ${WRN.line}` }}>
              <div style={{ fontWeight: 700 }}>{e.job_title || "Untitled job"}{e.title_only && <> {TITLE_ONLY}</>}</div>
              <div style={{ color: WRN.muted, fontSize: TYPE.secondary }}>
                {[e.client, e.location, fmtDate(e.saved_at)].filter(Boolean).join(" · ")}
              </div>
              {e.company_name && e.company_name !== company.name && <div style={{ color: WRN.muted, fontSize: TYPE.label }}>Saved as "{e.company_name}"</div>}
            </div>
          ))}
        </div>
      </SlideInPanel>

      <SlideInPanel open={!!contact} onClose={closeContact} title={contact ? `${contact.first_name} ${contact.last_name}` : ""}>
        {contact && (
          <div style={{ flex: 1, overflowY: "auto", padding: "16px 24px 24px", display: "flex", flexDirection: "column", gap: 14 }}>
            <button type="button" style={{ ...btnPrimary, background: WRN.navy, color: "#FFFFFF", border: "none", width: "100%", cursor: "pointer" }} onClick={() => { setContact(null); setPush({ kind: "contact", id: contact.id, name: `${contact.first_name} ${contact.last_name}`, company: displayName(company.name) }) }}>Push to client</button>
            <Field label="Title">{contact.title || <span style={{ color: WRN.muted }}>Not known</span>}</Field>
            <Field label="Role">{contact.role_tag || NOT_TAGGED}</Field>
            <Field label="LinkedIn">{contactLi ? <a href={contactLi} target="_blank" rel="noopener noreferrer" style={linkStyle}>{contactLi.replace(/^https?:\/\/(www\.)?/, "")}</a> : <span style={{ color: WRN.muted }}>None</span>}</Field>
            <Field label="Email">{contact.email ? <a href={`mailto:${contact.email}`} style={linkStyle}>{contact.email}</a> : <span style={{ color: WRN.muted }}>None</span>}</Field>
            <Field label="Verified">{contact.verified_at ? fmtDate(contact.verified_at) : <span style={{ color: WRN.muted }}>Not verified</span>}</Field>
            <Field label={`Given to (${contact.gives.length})`}>
              {contact.gives.length === 0 ? <span style={{ color: WRN.muted }}>Nobody yet</span> : (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {contact.gives.map((g, i) => <div key={i}>{g.client} <span style={{ color: WRN.muted }}>· {fmtDate(g.given_at)}</span></div>)}
                </div>
              )}
            </Field>
          </div>
        )}
      </SlideInPanel>
    </div>
  )
}

function Table({ head, cols, children }: { head: string[]; cols: string; children: ReactNode }) {
  return (
    <div style={{ overflowX: "auto" }}>
      <div style={{ minWidth: 640 }}>
        <div style={{ display: "grid", gridTemplateColumns: cols, gap: 12, padding: "0 0 8px", ...blueLabel }}>
          {head.map((h) => <span key={h}>{h}</span>)}
        </div>
        {children}
      </div>
    </div>
  )
}

function Row({ cols, children }: { cols: string; children: ReactNode }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: cols, gap: 12, padding: "10px 0", borderTop: `1px solid ${WRN.line}`, alignItems: "baseline", fontSize: TYPE.secondary, overflowWrap: "anywhere" }}>
      {children}
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div style={{ ...blueLabel, marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: TYPE.secondary }}>{children}</div>
    </div>
  )
}
