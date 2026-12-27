"use client"

// One job's company in Networking, reached from the JobFit job bar.
//
// Opening it links the job to its company (POST /api/network/companies/link-job),
// so there is no "add to Networking?" step. Only a name that LOOKS like a
// company already on the board stops to ask, once, with the import's choice:
// Match or Create new. Then the company: the people there first, and the ways
// to get someone (CompanyContactActions).
//
// A coach opens it with ?client_profile_id=, which authFetch carries through.

import { useCallback, useEffect, useState } from "react"
import { LIGHT as S, action as actionStyle, surfaceCard } from "../../../../../lib/theme/surfaces"
import { authFetch, subjectId, withSubject } from "../../authFetch"
import { CompanyContactActions } from "../../CompanyContactActions"
import { ContactCard } from "../../contacts/ContactCard"
import { type Contact } from "../../contacts/ContactRow"

type Company = { id: string; name: string }
type LinkResult =
  | { state: "linked"; company: Company; created: boolean; jobTitle: string | null }
  | { state: "choose"; name: string; suggestions: Company[]; jobTitle: string | null }
  | { state: "no_company"; jobTitle: string | null }

export function JobCompanyView({ applicationId }: { applicationId: string }) {
  const [result, setResult] = useState<LinkResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** Null until read: "not loaded" must not read as "nobody works there". */
  const [contacts, setContacts] = useState<Contact[] | null>(null)
  const [contactsError, setContactsError] = useState(false)

  const link = useCallback(async (choice?: string) => {
    setBusy(true)
    setError(null)
    try {
      const res = await authFetch("/api/network/companies/link-job", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ application_id: applicationId, ...(choice ? { choice } : {}) }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j?.ok) throw new Error(j?.error || "We couldn't open this job's company.")
      setResult(j)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }, [applicationId])

  useEffect(() => { void link() }, [link])

  const companyId = result?.state === "linked" ? result.company.id : null
  const loadContacts = useCallback(async () => {
    if (!companyId) return
    setContactsError(false)
    try {
      const res = await authFetch(`/api/network/contacts?company_id=${encodeURIComponent(companyId)}`)
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j?.ok) throw new Error("contacts")
      setContacts(j.contacts ?? [])
    } catch {
      setContactsError(true)
    }
  }, [companyId])
  useEffect(() => { void loadContacts() }, [loadContacts])

  const coachClientId = subjectId()
  const heading =
    result?.state === "linked" ? result.company.name
      : result?.state === "choose" ? result.name
      : "Networking"

  return (
    <main style={{ maxWidth: 820 }}>
      <div style={eyebrow}>Networking</div>
      <h1 style={{ fontSize: 34, fontWeight: 800, letterSpacing: -0.6, color: S.text.primary, margin: 0 }}>{heading}</h1>
      {result?.jobTitle && (
        <p style={{ color: S.text.muted, fontSize: 14.5, margin: "6px 0 0" }}>For the {result.jobTitle} job</p>
      )}

      {error && (
        <div style={cardStyle}>
          <p role="alert" style={{ ...body, color: S.meaning.error.ink, fontWeight: 700 }}>{error}</p>
          <button onClick={() => void link()} disabled={busy} style={{ ...actionStyle(S, "optional"), ...btn, marginTop: 14 }}>Try again</button>
        </div>
      )}
      {!result && !error && <p style={{ ...body, marginTop: 20 }}>Loading…</p>}

      {result?.state === "no_company" && (
        <div style={cardStyle}>
          <p style={body}>This job has no company name, so there is no company to open.</p>
        </div>
      )}

      {result?.state === "choose" && (
        <div style={cardStyle} data-testid="job-company-choice">
          <div style={{ fontSize: 17, fontWeight: 800, color: S.text.primary }}>Is {result.name} already on {coachClientId ? "the client's" : "your"} board?</div>
          <p style={{ ...body, marginTop: 6 }}>
            It looks like {result.suggestions.length === 1 ? "a company that is" : "companies that are"}. A match is remembered, so this name won&apos;t be asked again.
          </p>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 10, marginTop: 14 }}>
            {result.suggestions.map((s) => (
              <button key={s.id} onClick={() => void link(s.id)} disabled={busy} style={{ ...actionStyle(S, "optional"), ...btn }}>
                Match to {s.name}
              </button>
            ))}
            <button onClick={() => void link("create")} disabled={busy} style={{ ...actionStyle(S, "optional"), ...btn }}>
              Create new: {result.name}
            </button>
          </div>
        </div>
      )}

      {result?.state === "linked" && (
        <div style={{ marginTop: 20 }} data-testid="job-company">
          {contactsError ? (
            <p role="alert" style={{ ...body, color: S.meaning.error.ink, fontWeight: 700 }}>We couldn&apos;t load the contacts here.</p>
          ) : contacts === null ? (
            <p style={body}>Loading…</p>
          ) : (
            <>
              {contacts.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {contacts.map((c) => <ContactCard key={c.id} contact={c} hideCompany />)}
                </div>
              ) : (
                <p style={body}>No one at {result.company.name} yet. One person inside is worth more than ten applications.</p>
              )}
              <CompanyContactActions
                applicationId={applicationId}
                companyName={result.company.name}
                hasContacts={contacts.length > 0}
                addLabel={contacts.length > 0 ? "Add someone else" : `Add a contact at ${result.company.name}`}
                onCreated={() => void loadContacts()}
              />
            </>
          )}
        </div>
      )}

      <div style={{ display: "flex", gap: 20, flexWrap: "wrap", marginTop: 26 }}>
        <a href={withSubject("/dashboard/network")} style={quietLink}>See the full networking board</a>
        {/* The link is fixed from the job itself, which already has Unlink. A
            coach does that on the client's page, one click up in the bar. */}
        {!coachClientId && (
          <a href={`/dashboard/tracker/${encodeURIComponent(applicationId)}`} style={quietLink}>
            {result?.state === "linked" ? "Wrong company? Change it on the job" : "Open the job"}
          </a>
        )}
      </div>
    </main>
  )
}

const eyebrow: React.CSSProperties = {
  fontSize: 12, fontWeight: 800, letterSpacing: 1.4, textTransform: "uppercase",
  color: S.meaning.replied.ink, marginBottom: 6,
}
const body: React.CSSProperties = { fontSize: 14.5, lineHeight: "21px", color: S.text.muted, margin: 0 }
const btn: React.CSSProperties = { borderRadius: 10, padding: "10px 18px", fontSize: 14, fontFamily: "inherit" }
const cardStyle: React.CSSProperties = { ...surfaceCard(S), borderRadius: 14, padding: "18px 22px", marginTop: 20 }
const quietLink: React.CSSProperties = { fontSize: 13.5, fontWeight: 700, color: S.action.quietInk, textDecoration: "none" }
