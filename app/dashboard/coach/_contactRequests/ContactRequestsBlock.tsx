"use client"

// Coach Home: Contact requests. Every "Request a contact from my coach" from
// any client this coach, or a coach they delegate for, can reach
// (GET /api/coach/contact-requests). Open requests first, then notified ones,
// each newest first.
//
// An open row opens the client's Networking board on that company, where the
// coach adds the contact and message and presses Notify client on the
// contact. A notified row opens the contact.

import { useEffect, useState } from "react"
import { T } from "../../../../lib/dashboard-theme"

export type ContactRequestRow = {
  id: string
  client_profile_id: string
  client_name: string
  job_title: string | null
  company_name: string | null
  company_id: string | null
  status: "requested" | "notified"
  requested_at: string
  notified_at: string | null
  contact_id: string | null
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })

export function rowHref(r: ContactRequestRow): string {
  const subject = `client_profile_id=${encodeURIComponent(r.client_profile_id)}`
  if (r.status === "notified" && r.contact_id) return `/dashboard/network/contacts/${r.contact_id}?${subject}`
  return `/dashboard/network?${subject}${r.company_id ? `&company_id=${encodeURIComponent(r.company_id)}` : ""}`
}

export function useContactRequests(authFetch: (url: string) => Promise<Response>) {
  const [rows, setRows] = useState<ContactRequestRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const res = await authFetch("/api/coach/contact-requests")
        const j = await res.json().catch(() => ({}))
        if (!live) return
        if (!res.ok || !j?.ok) { setError(j?.error || `Couldn't load contact requests (${res.status})`); return }
        const all = (j.requests ?? []) as ContactRequestRow[]
        setRows([...all.filter((r) => r.status === "requested"), ...all.filter((r) => r.status !== "requested")])
      } catch {
        if (live) setError("Couldn't load contact requests.")
      }
    })()
    return () => { live = false }
  }, [authFetch])
  return { rows, error, openCount: rows?.filter((r) => r.status === "requested").length }
}

const th: React.CSSProperties = { textAlign: "left", fontSize: 12, fontWeight: 700, color: T.MUTED, padding: "6px 10px 6px 0", whiteSpace: "nowrap" }
const td: React.CSSProperties = { fontSize: 13.5, color: T.TEXT, padding: "8px 10px 8px 0", verticalAlign: "top" }

export function ContactRequestsBlock({ rows, error }: { rows: ContactRequestRow[] | null; error: string | null }) {
  if (error) return <p style={{ fontSize: 13, color: T.ERROR, margin: 0 }}>{error}</p>
  if (!rows) return null
  if (!rows.length) return <p style={{ fontSize: 13, color: T.MUTED, margin: 0 }}>No contact requests from your clients.</p>
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse" }} data-testid="contact-requests">
        <thead>
          <tr>
            <th style={th}>Client</th>
            <th style={th}>Job</th>
            <th style={th}>Company</th>
            <th style={th}>Date</th>
            <th style={th}>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const open = r.status === "requested"
            return (
              <tr key={r.id} style={{ borderTop: `1px solid ${T.BORDER_SOFT}` }}>
                <td style={{ ...td, fontWeight: 700 }}>
                  <a href={rowHref(r)} style={{ color: T.INK_LINK, textDecoration: "none" }}>{r.client_name}</a>
                </td>
                <td style={td}>{r.job_title || "-"}</td>
                <td style={td}>{r.company_name || "-"}</td>
                <td style={{ ...td, whiteSpace: "nowrap" }}>{day(r.requested_at)}</td>
                <td style={{ ...td, whiteSpace: "nowrap", fontWeight: 700, color: open ? T.INK_EMPHASIS : T.MUTED }}>
                  {open ? "Requested" : `Notified${r.notified_at ? ` ${day(r.notified_at)}` : ""}`}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
