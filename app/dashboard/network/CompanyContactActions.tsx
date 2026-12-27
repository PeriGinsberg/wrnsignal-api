"use client"

// The two ways to get a person at a company, for one job: add someone
// yourself, or ask your coach for someone. Shared by the job page
// (tracker/[applicationId]/NetworkAtCompany) and the page the JobFit bar's
// Networking stop opens (network/job/[applicationId]).
//
// Add opens the pop-up in place with the company filled in. It is primary
// while nobody is here and steps down once people are, because then they are
// the content. The request is always secondary, shows only with a coach to
// ask, and while one is open becomes a status chip in the same spot, so a
// second press cannot look like the first.
//
// A COACH SEES NO REQUEST BUTTON: only the client can ask. They still see that
// the client asked, because adding the contact is the answer to it.

import { useCallback, useEffect, useState } from "react"
import { LIGHT as S, action as actionStyle } from "../../../lib/theme/surfaces"
import { ProfileIcon } from "../../../components/icons"
import { AddContactForm } from "./AddContactForm"
import { authFetch, subjectId, withSubject } from "./authFetch"

/** GET /api/network/contact-requests?application_id=, newest first. */
type ContactRequest = {
  id: string
  status: "requested" | "notified" | "closed"
  requested_at: string
  notified_at: string | null
  closed_at: string | null
  contact_id: string | null
  contact_name: string | null
  coach_name: string | null
  closed_by_name: string | null
}
type RequestState = { hasCoach: boolean; coachName: string | null; requests: ContactRequest[] }

function shortDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" })
}

export function CompanyContactActions({ applicationId, companyName, hasContacts, addLabel, onCreated }: {
  applicationId: string
  /** The company as the BOARD spells it. It pre-fills the pop-up, and any
   *  other spelling would create a second company. */
  companyName: string
  hasContacts: boolean
  addLabel: string
  onCreated: () => void
}) {
  const [addOpen, setAddOpen] = useState(false)
  /**
   * Null until read, and stays null if the read fails: the request block then
   * simply does not render, because offering a button we cannot show the state
   * of would invite a duplicate.
   */
  const [reqState, setReqState] = useState<RequestState | null>(null)
  const [requesting, setRequesting] = useState(false)
  const [reqErr, setReqErr] = useState<string | null>(null)
  const coachView = subjectId() !== null

  const load = useCallback(async () => {
    try {
      const r = await authFetch(`/api/network/contact-requests?application_id=${encodeURIComponent(applicationId)}`)
      const j = await r.json().catch(() => ({}))
      if (r.ok && j?.ok) setReqState({ hasCoach: !!j.has_coach, coachName: j.coach_name ?? null, requests: j.requests ?? [] })
    } catch { /* the request block just stays hidden */ }
  }, [applicationId])

  useEffect(() => { void load() }, [load])

  async function requestContact() {
    if (requesting) return
    setRequesting(true)
    setReqErr(null)
    try {
      const res = await authFetch("/api/network/contact-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ application_id: applicationId }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j?.ok) throw new Error(j?.error || "That didn't send.")
      await load()
    } catch (e: unknown) {
      setReqErr(e instanceof Error ? e.message : String(e))
    } finally {
      setRequesting(false)
    }
  }

  const open = reqState?.requests.find((r) => r.status === "requested") ?? null
  // The newest finished request, notified or closed, when nothing is open.
  const lastDone = open ? null : reqState?.requests[0] ?? null
  const coach = reqState?.coachName || "your coach"

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 14, flexWrap: "wrap" }}>
        <button
          onClick={() => setAddOpen(true)}
          data-testid="add-contact-here"
          style={{
            ...actionStyle(S, hasContacts ? "optional" : "primary"),
            borderRadius: 10, padding: "10px 18px", fontSize: 14, fontFamily: "inherit",
          }}
        >
          {addLabel}
        </button>
        {reqState?.hasCoach && (open ? (
          <span
            data-testid="request-chip"
            style={{
              display: "inline-flex", alignItems: "center", gap: 6, background: "#B6F2F8", color: "#08203F",
              borderRadius: 999, padding: "6px 14px", fontSize: 13.5, fontWeight: 700,
            }}
          >
            <ProfileIcon size={16} />
            {coachView
              ? `Contact requested by the client on ${shortDay(open.requested_at)}`
              : `Contact requested from ${coach} on ${shortDay(open.requested_at)}`}
          </span>
        ) : !coachView && (
          <button
            onClick={() => void requestContact()}
            disabled={requesting}
            data-testid="request-contact"
            style={{
              ...actionStyle(S, "optional"), borderRadius: 10, padding: "9px 16px", fontSize: 14, fontFamily: "inherit",
              display: "inline-flex", alignItems: "center", gap: 8, opacity: requesting ? 0.6 : 1,
            }}
          >
            <ProfileIcon size={18} />
            {requesting ? "Sending…" : "Request a contact from my coach"}
          </button>
        ))}
      </div>

      {/* What happened to the last request, when none is open. */}
      {reqState?.hasCoach && lastDone && (
        <div data-testid="contact-request" style={{ marginTop: 10, fontSize: 13.5, color: S.text.muted, lineHeight: "20px" }}>
          {lastDone.status === "closed" ? (
            <span data-testid="request-closed">
              Request closed by {lastDone.closed_by_name || "your coach"}
              {lastDone.closed_at ? ` on ${shortDay(lastDone.closed_at)}` : ""}.
            </span>
          ) : (
            <span>
              {lastDone.coach_name || "Your coach"} added{" "}
              {lastDone.contact_id ? (
                <a href={withSubject(`/dashboard/network/contacts/${lastDone.contact_id}`)} style={{ color: S.action.quietInk, fontWeight: 700, textDecoration: "none" }}>
                  {lastDone.contact_name || "a contact"}
                </a>
              ) : (lastDone.contact_name || "a contact")}
              {lastDone.notified_at ? ` on ${shortDay(lastDone.notified_at)}` : ""}.
            </span>
          )}
        </div>
      )}
      {reqErr && (
        <p style={{ fontSize: 13.5, fontWeight: 700, color: S.meaning.error.ink, margin: "8px 0 0" }}>{reqErr}</p>
      )}

      {addOpen && (
        <AddContactForm
          initialCompany={companyName}
          onClose={() => setAddOpen(false)}
          onCreated={() => { onCreated(); void load() }}
        />
      )}
    </>
  )
}
