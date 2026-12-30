"use client"

// Coach Home: Contact requests. Every "Request a contact from my coach" from
// any client this coach, or a coach they delegate for, can reach
// (GET /api/coach/contact-requests).
//
//   Open        newest first. Each row opens the client's Networking board on
//               that company, and has Close (with a confirm) for a request
//               that cannot or need not be filled: no email to the client.
//   Completed   notified and closed requests, folded by default, newest
//               finished first. A request moves here on its own once a coach
//               presses Notify client or Close.
//
// The section header counts open requests only.

import { useCallback, useEffect, useState } from "react"
import { T } from "../../../../lib/dashboard-theme"
import { NotAppliedFlag } from "../../NotAppliedFlag"

export type ContactRequestRow = {
  id: string
  client_profile_id: string
  client_name: string
  job_title: string | null
  company_name: string | null
  company_id: string | null
  status: "requested" | "notified" | "closed"
  requested_at: string
  notified_at: string | null
  closed_at: string | null
  closed_by_name: string | null
  contact_id: string | null
  /** The contact this request was notified with. */
  contact_name?: string | null
  /** The job is Networking only right now: the client has not applied. */
  not_applied?: boolean
}

type Fetcher = (url: string, opts?: RequestInit) => Promise<Response>

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
const finishedAt = (r: ContactRequestRow) => r.notified_at || r.closed_at || r.requested_at

export function rowHref(r: ContactRequestRow): string {
  const subject = `client_profile_id=${encodeURIComponent(r.client_profile_id)}`
  if (r.status === "notified" && r.contact_id) return `/dashboard/network/contacts/${r.contact_id}?${subject}`
  return `/dashboard/network?${subject}${r.company_id ? `&company_id=${encodeURIComponent(r.company_id)}` : ""}`
}

export function useContactRequests(authFetch: Fetcher) {
  const [rows, setRows] = useState<ContactRequestRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(async () => {
    try {
      const res = await authFetch("/api/coach/contact-requests")
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j?.ok) { setError(j?.error || `Couldn't load contact requests (${res.status})`); return }
      setError(null)
      setRows((j.requests ?? []) as ContactRequestRow[])
    } catch {
      setError("Couldn't load contact requests.")
    }
  }, [authFetch])
  useEffect(() => { void reload() }, [reload])
  const open = rows?.filter((r) => r.status === "requested") ?? null
  const done = rows
    ? rows.filter((r) => r.status !== "requested").sort((a, b) => finishedAt(b).localeCompare(finishedAt(a)))
    : null
  return { open, done, error, reload, openCount: open?.length }
}

const th: React.CSSProperties = { textAlign: "left", fontSize: 12, fontWeight: 700, color: T.MUTED, padding: "6px 10px 6px 0", whiteSpace: "nowrap" }
const td: React.CSSProperties = { fontSize: 13.5, color: T.TEXT, padding: "8px 10px 8px 0", verticalAlign: "top" }
const linkBtn: React.CSSProperties = {
  background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit",
  fontSize: 13, fontWeight: 700, color: T.INK_LINK, textDecoration: "underline",
}

function Head({ last }: { last: string }) {
  return (
    <thead>
      <tr>
        <th style={th}>Client</th>
        <th style={th}>Job</th>
        <th style={th}>Company</th>
        <th style={th}>Date</th>
        <th style={th}>{last}</th>
      </tr>
    </thead>
  )
}

function Cells({ r }: { r: ContactRequestRow }) {
  return (
    <>
      <td style={{ ...td, fontWeight: 700 }}>
        <a href={rowHref(r)} style={{ color: T.INK_LINK, textDecoration: "none" }}>{r.client_name}</a>
      </td>
      <td style={td}>
        {r.job_title || "-"}
        {r.not_applied && <div style={{ marginTop: 4 }}><NotAppliedFlag /></div>}
      </td>
      <td style={td}>{r.company_name || "-"}</td>
      <td style={{ ...td, whiteSpace: "nowrap" }}>{day(r.requested_at)}</td>
    </>
  )
}

export function ContactRequestsBlock({ open, done, error, authFetch, onChanged }: {
  open: ContactRequestRow[] | null
  done: ContactRequestRow[] | null
  error: string | null
  authFetch: Fetcher
  onChanged: () => void
}) {
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [rowErr, setRowErr] = useState<{ id: string; msg: string } | null>(null)
  const [showDone, setShowDone] = useState(false)

  async function close(r: ContactRequestRow) {
    setBusy(r.id); setRowErr(null)
    try {
      const res = await authFetch(
        `/api/network/contact-requests/${encodeURIComponent(r.id)}/close?client_profile_id=${encodeURIComponent(r.client_profile_id)}`,
        { method: "POST", body: "{}" },
      )
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j?.ok) throw new Error(j?.error || `Couldn't close (${res.status})`)
      setConfirming(null)
      onChanged()
    } catch (e: unknown) {
      setRowErr({ id: r.id, msg: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(null)
    }
  }

  if (error) return <p style={{ fontSize: 13, color: T.ERROR, margin: 0 }}>{error}</p>
  if (!open || !done) return null

  return (
    <div data-testid="contact-requests">
      {open.length === 0 ? (
        <p style={{ fontSize: 13, color: T.MUTED, margin: 0 }}>No open contact requests.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }} data-testid="contact-requests-open">
            <Head last="" />
            <tbody>
              {open.map((r) => (
                <tr key={r.id} style={{ borderTop: `1px solid ${T.BORDER_SOFT}` }}>
                  <Cells r={r} />
                  <td style={{ ...td, whiteSpace: "nowrap", textAlign: "right" }}>
                    {confirming === r.id ? (
                      <span style={{ display: "inline-flex", gap: 12, alignItems: "center" }}>
                        <span style={{ fontSize: 13, color: T.MUTED }}>Close without a contact? The client gets no email.</span>
                        <button onClick={() => void close(r)} disabled={busy === r.id} style={linkBtn} data-testid="close-request-confirm">
                          {busy === r.id ? "Closing…" : "Yes, close"}
                        </button>
                        <button onClick={() => setConfirming(null)} disabled={busy === r.id} style={{ ...linkBtn, color: T.MUTED }}>
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button onClick={() => { setConfirming(r.id); setRowErr(null) }} style={linkBtn} data-testid="close-request">
                        Close
                      </button>
                    )}
                    {rowErr?.id === r.id && <div style={{ fontSize: 12.5, color: T.ERROR, marginTop: 4 }}>{rowErr.msg}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {done.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <button
            onClick={() => setShowDone((v) => !v)}
            aria-expanded={showDone}
            data-testid="contact-requests-completed-toggle"
            style={{ ...linkBtn, textDecoration: "none", color: T.MUTED }}
          >
            {showDone ? "▾" : "▸"} Completed ({done.length})
          </button>
          {showDone && (
            <div style={{ overflowX: "auto", marginTop: 6 }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }} data-testid="contact-requests-completed">
                <Head last="Status" />
                <tbody>
                  {done.map((r) => (
                    <tr key={r.id} style={{ borderTop: `1px solid ${T.BORDER_SOFT}` }}>
                      <Cells r={r} />
                      <td style={{ ...td, whiteSpace: "nowrap", color: T.MUTED }}>
                        {r.status === "notified" ? (
                          <>
                            {`Notified${r.notified_at ? ` ${day(r.notified_at)}` : ""}`}
                            {/* Which contact, per request: two jobs at one
                                company can each have their own. */}
                            {r.contact_id && (
                              <>
                                {": "}
                                <a href={rowHref(r)} style={{ color: T.INK_LINK, textDecoration: "none" }} data-testid="request-contact-link">
                                  {r.contact_name || "the contact"}
                                </a>
                              </>
                            )}
                          </>
                        ) : (
                          `Closed${r.closed_by_name ? ` by ${r.closed_by_name}` : ""}${r.closed_at ? ` ${day(r.closed_at)}` : ""}`
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
