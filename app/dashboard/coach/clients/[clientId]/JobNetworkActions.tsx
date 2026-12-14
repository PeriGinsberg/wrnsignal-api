"use client"

// JobNetworkActions: under LinkCompanyControl on a coach's view of one client
// job, once the job is linked to a company on the client's board.
//
//   Add a contact at [company]       the add-contact pop-up, right here, with
//                                    the company filled in, writing to the
//                                    CLIENT'S board (subjectProfileId)
//   Open [company] in Networking     the client's board, filtered to it
//   the job's contact request        if the client asked for one: when, and
//                                    whether they have been notified

import { useCallback, useEffect, useState } from "react"
import { TYPE } from "../../../../../lib/theme/surfaces"
import { T } from "../../../../../lib/dashboard-theme"
import { AddContactForm } from "../../../network/AddContactForm"

type Request = {
  id: string
  status: "requested" | "notified" | "closed"
  requested_at: string
  notified_at: string | null
  closed_at: string | null
  closed_by_name: string | null
  contact_id: string | null
  contact_name: string | null
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })

export function JobNetworkActions({ clientProfileId, applicationId, company, authFetch }: {
  clientProfileId: string
  applicationId: string
  company: { id: string; name: string }
  authFetch: (url: string, opts?: RequestInit) => Promise<Response>
}) {
  const [addOpen, setAddOpen] = useState(false)
  const [request, setRequest] = useState<Request | null>(null)
  const subject = `client_profile_id=${encodeURIComponent(clientProfileId)}`

  const load = useCallback(async () => {
    try {
      const res = await authFetch(`/api/network/contact-requests?application_id=${encodeURIComponent(applicationId)}&${subject}`)
      const j = await res.json().catch(() => ({}))
      if (res.ok && j?.ok) setRequest((j.requests ?? [])[0] ?? null)
    } catch { /* the line just does not show */ }
  }, [authFetch, applicationId, subject])

  useEffect(() => { void load() }, [load])

  const link: React.CSSProperties = {
    background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit",
    fontSize: TYPE.secondary, fontWeight: 700, color: T.INK_LINK, textDecoration: "underline",
  }
  const boardHref = `/dashboard/network?${subject}&company_id=${encodeURIComponent(company.id)}`

  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        <button onClick={() => setAddOpen(true)} style={link} data-testid="coach-add-contact">
          Add a contact at {company.name}
        </button>
        <a href={boardHref} style={link} data-testid="coach-open-in-networking">
          Open {company.name} in Networking
        </a>
      </div>

      {request && (
        <div style={{ marginTop: 8, fontSize: TYPE.secondary, color: T.MUTED }} data-testid="coach-contact-request">
          {request.status === "requested" ? (
            <>
              <strong style={{ color: T.TEXT }}>Contact requested</strong> by the client on {day(request.requested_at)}.
              Add the contact (a suggested message is optional), then press Notify client on the contact&apos;s page.
            </>
          ) : request.status === "closed" ? (
            <>
              Request closed{request.closed_by_name ? ` by ${request.closed_by_name}` : ""}
              {request.closed_at ? ` on ${day(request.closed_at)}` : ""}.
            </>
          ) : (
            <>
              Client notified{request.notified_at ? ` on ${day(request.notified_at)}` : ""}
              {request.contact_id && (
                <>
                  :{" "}
                  <a href={`/dashboard/network/contacts/${request.contact_id}?${subject}`} style={{ color: T.INK_LINK }}>
                    {request.contact_name || "the contact"}
                  </a>
                </>
              )}
              .
            </>
          )}
        </div>
      )}

      {addOpen && (
        <AddContactForm
          initialCompany={company.name}
          subjectProfileId={clientProfileId}
          onClose={() => setAddOpen(false)}
          onCreated={() => {}}
        />
      )}
    </div>
  )
}
