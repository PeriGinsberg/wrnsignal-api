"use client"

// Notify client: on a coach's view of a client's contact, when the client has
// an open "Request a contact from my coach" at this contact's company.
//
// Always available here: the contact exists, which is all a request needs. A
// suggested message (a draft in the composer above) is optional. With one,
// the client gets "Your coach added a contact and suggested message for
// [company]"; without, "Your coach added a contact for [company]" and is asked
// to write their own. Either way the email links to this contact and the
// request closes. POST /api/network/contact-requests/[id]/notify does the
// checks again.

import { useCallback, useEffect, useState } from "react"
import { LIGHT as S, action as actionStyle, surfaceCard } from "../../../../../lib/theme/surfaces"
import { authFetch } from "../../authFetch"

type OpenRequest = { id: string; status: string; requested_at: string; job_title: string | null; company_name: string | null }

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" })

export function NotifyClientPanel({ contactId, companyId, hasDraft }: {
  contactId: string
  companyId: string
  /** A suggested message is saved on this contact. */
  hasDraft: boolean
}) {
  const [open, setOpen] = useState<OpenRequest[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await authFetch(`/api/network/contact-requests?company_id=${encodeURIComponent(companyId)}`)
      const j = await res.json().catch(() => ({}))
      if (res.ok && j?.ok) setOpen((j.requests ?? []).filter((r: OpenRequest) => r.status === "requested"))
    } catch { /* nothing to show */ }
  }, [companyId])

  useEffect(() => { void load() }, [load])

  async function notify(id: string) {
    if (busy) return
    setBusy(id); setErr(null)
    try {
      const res = await authFetch(`/api/network/contact-requests/${encodeURIComponent(id)}/notify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contact_id: contactId }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j?.ok) throw new Error(j?.error || `That didn't send (${res.status}).`)
      setDone(`Client notified. Email sent to ${j.emailed_to}.`)
      await load()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  if (!open.length && !done) return null

  return (
    <section data-testid="notify-client" style={{ ...surfaceCard(S), borderRadius: 14, padding: "16px 20px", marginTop: 14 }}>
      {open.map((r) => (
        <div key={r.id} style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", marginBottom: 8 }}>
          <span style={{ fontSize: 14, color: S.text.primary, flex: "1 1 260px" }}>
            The client asked for a contact at {r.company_name || "this company"}
            {r.job_title ? ` for ${r.job_title}` : ""} on {day(r.requested_at)}.
          </span>
          <button
            onClick={() => void notify(r.id)}
            disabled={busy !== null}
            data-testid="notify-client-button"
            style={{
              ...actionStyle(S, "primary"), borderRadius: 10, padding: "9px 16px", fontSize: 14, fontFamily: "inherit",
              cursor: !busy ? "pointer" : "default", opacity: !busy ? 1 : 0.55,
            }}
          >
            {busy === r.id ? "Sending…" : "Notify client"}
          </button>
        </div>
      ))}
      {open.length > 0 && (
        <p style={{ fontSize: 13.5, color: S.text.muted, margin: "4px 0 0" }}>
          {hasDraft
            ? "The email includes your suggested message."
            : "No suggested message saved. The email will ask the client to write their own."}
        </p>
      )}
      {done && <p style={{ fontSize: 13.5, fontWeight: 700, color: S.text.primary, margin: "6px 0 0" }}>{done}</p>}
      {err && <p style={{ fontSize: 13.5, fontWeight: 700, color: S.meaning.error.ink, margin: "6px 0 0" }}>{err}</p>}
    </section>
  )
}
