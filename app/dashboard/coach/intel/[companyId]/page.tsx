"use client"

// Company Intel: one company, read-only, in the order of the decisions doc
// (docs/intel-database-decisions.md, "Company page"): header, Jobs we have
// proof of, Contacts. Programs and the one-line description come later: nothing
// stores them yet. Data: app/api/coach/intel/companies/[companyId].

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react"
import { useParams, useRouter } from "next/navigation"
import { T, btnSecondary, card } from "../../../../../lib/dashboard-theme"
import { TYPE } from "../../../../../lib/theme/surfaces"
import { authFetch } from "../../_tasks/taskClient"
import { InfoCard } from "../../InfoCard"
import { SlideInPanel } from "../../../../../components/ui/SlideInPanel"
import { boardUrl, giveStatus, GIVE_LIMIT, GIVE_WINDOW_DAYS, groupRoles, topLocations, verifyState, websiteUrl } from "../../../../../lib/intel/view"
import type { IntelCompanyPage } from "../../../../api/coach/intel/companies/[companyId]/route"
import { chip, chipOk, chipWarn, CollapsibleSection, fmtDate, linkStyle } from "../ui"

const TOP_ROLES = 10
type Contact = IntelCompanyPage["contacts"][number]
const NOT_TAGGED = <span style={{ color: T.MUTED }}>Not tagged yet</span>

export default function CompanyIntelCompanyPage() {
  const params = useParams()
  const router = useRouter()
  const companyId = params.companyId as string
  const [data, setData] = useState<IntelCompanyPage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [allRoles, setAllRoles] = useState(false)
  const [jobsOpen, setJobsOpen] = useState(false)
  const [contact, setContact] = useState<Contact | null>(null)
  const closeJobs = useCallback(() => setJobsOpen(false), [])
  const closeContact = useCallback(() => setContact(null), [])

  useEffect(() => {
    let live = true
    setData(null); setError(null)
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
  }, [companyId, router])

  const roles = useMemo(() => groupRoles(data?.evidence ?? []), [data])
  const locations = useMemo(() => topLocations(data?.evidence ?? []), [data])

  const frame = { padding: "24px max(16px, env(safe-area-inset-right, 0px)) 48px max(16px, env(safe-area-inset-left, 0px))", maxWidth: 1280, margin: "0 auto", color: T.TEXT, display: "flex", flexDirection: "column" as const, gap: 16 }
  const back = <a href="/dashboard/coach/intel" style={{ ...linkStyle, fontSize: TYPE.secondary }}>← Company Intel</a>
  if (error) return <div style={frame}>{back}<div style={{ ...card, padding: 16, color: T.ERROR, background: T.ERROR_BG }}>Could not load this company: {error}</div></div>
  if (!data) return <div style={frame}>{back}<div style={{ color: T.MUTED }}>Loading…</div></div>

  const { company, spellings, evidence, contacts } = data
  const site = websiteUrl(company.domain)
  const board = boardUrl(company.board_source, company.board_slug)
  const now = Date.now()

  return (
    <div style={frame}>
      {back}
      <h1 style={{ fontSize: TYPE.title, fontWeight: 900, margin: 0 }}>{company.name}</h1>

      <div>
        <InfoCard
          title="Company"
          groups={[
            {
              title: "Profile",
              rows: [
                { label: "Industry", value: company.industry.length ? <span style={{ display: "inline-flex", gap: 6, flexWrap: "wrap" }}>{company.industry.map((t) => <span key={t} style={chip}>{t}</span>)}</span> : NOT_TAGGED },
                { label: "Locations", clamp: 2, value: locations.length ? locations.map((l) => `${l.location} (${l.count})`).join(" · ") : NOT_TAGGED },
                { label: "Also saved as", clamp: 2, show: spellings.length > 0, value: spellings.join(" · ") },
              ],
            },
            {
              title: "Links",
              rows: [
                { label: "Website", value: site ? <a href={site} target="_blank" rel="noopener noreferrer" style={linkStyle}>{company.domain}</a> : NOT_TAGGED },
                { label: "Job board", value: board ? <a href={board} target="_blank" rel="noopener noreferrer" style={linkStyle}>{board.replace(/^https:\/\//, "")}</a> : <span style={{ color: T.MUTED }}>Not found yet</span> },
              ],
            },
          ]}
        />
      </div>

      <div>
        <CollapsibleSection
          title="Jobs we have proof of"
          count={evidence.length ? `${roles.length} ${roles.length === 1 ? "role" : "roles"} · ${evidence.length} saved ${evidence.length === 1 ? "job" : "jobs"}` : undefined}
          extra={evidence.length ? <button type="button" style={{ ...btnSecondary, minHeight: 30, padding: "0 12px", fontSize: TYPE.secondary }} onClick={() => setJobsOpen(true)}>See every saved job</button> : undefined}
        >
          {roles.length === 0 ? (
            <div style={{ color: T.MUTED }}>No saved jobs yet. This company is on a networking board only.</div>
          ) : (
            <>
              <Table head={["Role", "Saved", "Last seen", "Latest title"]} cols="minmax(180px, 2fr) 70px 120px minmax(160px, 2fr)">
                {(allRoles ? roles : roles.slice(0, TOP_ROLES)).map((r) => (
                  <Row key={r.key} cols="minmax(180px, 2fr) 70px 120px minmax(160px, 2fr)">
                    <b>{r.role}</b>
                    <span>{r.count}×</span>
                    <span style={{ color: T.MUTED }}>{fmtDate(r.lastSeen)}</span>
                    <span style={{ color: T.MUTED }}>{r.example === r.role ? "Same" : r.example}</span>
                  </Row>
                ))}
              </Table>
              {roles.length > TOP_ROLES && (
                <button type="button" style={{ ...btnSecondary, marginTop: 12 }} onClick={() => setAllRoles((v) => !v)}>
                  {allRoles ? `Show the top ${TOP_ROLES}` : `Show all ${roles.length} roles`}
                </button>
              )}
            </>
          )}
        </CollapsibleSection>
      </div>

      <div>
        <CollapsibleSection title="Contacts" count={contacts.length ? String(contacts.length) : undefined}>
          {contacts.length === 0 ? (
            <div style={{ color: T.MUTED }}>No shared contacts at this company yet.</div>
          ) : (
            <Table head={["Name", "Role", "Verified", "Given to", "Status"]} cols="minmax(200px, 2fr) 130px 130px minmax(160px, 2fr) 150px">
              {contacts.map((c) => {
                const st = giveStatus(c.gives.map((g) => g.given_at), now)
                const v = verifyState(c.verified_at, now)
                return (
                  <Row key={c.id} cols="minmax(200px, 2fr) 130px 130px minmax(160px, 2fr) 150px">
                    <span style={{ minWidth: 0 }}>
                      <button type="button" onClick={() => setContact(c)} style={{ ...linkStyle, background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", fontSize: "inherit", textAlign: "left" }}>
                        {c.first_name} {c.last_name}
                      </button>
                      {c.title && <div style={{ color: T.MUTED, fontSize: TYPE.label }}>{c.title}</div>}
                    </span>
                    <span>{c.role_tag ? <span style={chip}>{c.role_tag}</span> : NOT_TAGGED}</span>
                    <span>{v === "never" ? <span style={{ color: T.MUTED }}>Not verified</span> : v === "stale" ? <span style={chipWarn}>Re-verify</span> : fmtDate(c.verified_at!)}</span>
                    <span style={{ minWidth: 0 }}>{c.gives.length ? c.gives.map((g) => g.client).join(", ") : <span style={{ color: T.MUTED }}>Nobody yet</span>}</span>
                    <span>{st.atLimit ? <span style={chipWarn} title={`Given to ${GIVE_LIMIT} clients in ${GIVE_WINDOW_DAYS} days`}>At limit until {fmtDate(st.freeOn!)}</span> : <span style={chipOk}>Available</span>}</span>
                  </Row>
                )
              })}
            </Table>
          )}
        </CollapsibleSection>
      </div>

      <SlideInPanel open={jobsOpen} onClose={closeJobs} title={`Every saved job (${evidence.length})`}>
        <div style={{ flex: 1, overflowY: "auto", padding: "8px 24px 24px" }}>
          {evidence.map((e) => (
            <div key={e.id} style={{ padding: "10px 0", borderBottom: `1px solid ${T.BORDER_SOFT}` }}>
              <div style={{ fontWeight: 700 }}>{e.job_title || "Untitled job"}</div>
              <div style={{ color: T.MUTED, fontSize: TYPE.secondary }}>
                {[e.client, e.location, fmtDate(e.saved_at)].filter(Boolean).join(" · ")}
              </div>
              {e.company_name && e.company_name !== company.name && <div style={{ color: T.MUTED, fontSize: TYPE.label }}>Saved as "{e.company_name}"</div>}
            </div>
          ))}
        </div>
      </SlideInPanel>

      <SlideInPanel open={!!contact} onClose={closeContact} title={contact ? `${contact.first_name} ${contact.last_name}` : ""}>
        {contact && (
          <div style={{ flex: 1, overflowY: "auto", padding: "16px 24px 24px", display: "flex", flexDirection: "column", gap: 14 }}>
            <Field label="Title">{contact.title || <span style={{ color: T.MUTED }}>Not known</span>}</Field>
            <Field label="Role">{contact.role_tag || NOT_TAGGED}</Field>
            <Field label="LinkedIn">{contact.linkedin_url ? <a href={contact.linkedin_url} target="_blank" rel="noopener noreferrer" style={linkStyle}>{contact.linkedin_url.replace(/^https?:\/\/(www\.)?/, "")}</a> : <span style={{ color: T.MUTED }}>None</span>}</Field>
            <Field label="Email">{contact.email ? <a href={`mailto:${contact.email}`} style={linkStyle}>{contact.email}</a> : <span style={{ color: T.MUTED }}>None</span>}</Field>
            <Field label="Verified">{contact.verified_at ? fmtDate(contact.verified_at) : <span style={{ color: T.MUTED }}>Not verified</span>}</Field>
            <Field label={`Given to (${contact.gives.length})`}>
              {contact.gives.length === 0 ? <span style={{ color: T.MUTED }}>Nobody yet</span> : (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {contact.gives.map((g, i) => <div key={i}>{g.client} <span style={{ color: T.MUTED }}>· {fmtDate(g.given_at)}</span></div>)}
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
        <div style={{ display: "grid", gridTemplateColumns: cols, gap: 12, padding: "0 0 8px", fontSize: TYPE.label, fontWeight: 900, letterSpacing: 0.4, color: T.MUTED, textTransform: "uppercase" }}>
          {head.map((h) => <span key={h}>{h}</span>)}
        </div>
        {children}
      </div>
    </div>
  )
}

function Row({ cols, children }: { cols: string; children: ReactNode }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: cols, gap: 12, padding: "10px 0", borderTop: `1px solid ${T.BORDER_SOFT}`, alignItems: "baseline", fontSize: TYPE.secondary, overflowWrap: "anywhere" }}>
      {children}
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div style={{ fontSize: TYPE.label, fontWeight: 900, letterSpacing: 0.4, color: T.MUTED, textTransform: "uppercase", marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: TYPE.secondary }}>{children}</div>
    </div>
  )
}
