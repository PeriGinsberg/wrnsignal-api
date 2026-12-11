"use client"

// Deliver campaign: the coach's last networking step, on the Import page.
// Copies the "Cold Networking with SIGNAL" guide into the client's Networking
// folder, shows it in their library and emails them. State comes from the
// server, so leaving and coming back keeps it. Replaces the Networking Plan
// buttons and status bar.

import { useCallback, useEffect, useState } from "react"
import { T, eyebrow, card } from "../../../../lib/dashboard-theme"
import { authFetch, getToken, withSubject } from "../authFetch"

type Delivery = {
  drive_file_url: string | null
  delivered_at: string | null
  client_email_sent_at: string | null
  client_email_sent_count: number
  client_email_to: string | null
  client_email_error: string | null
  ghl_error: string | null
  error: string | null
}
type State = { messages: number; delivery: Delivery | null }

async function post(url: string) {
  const token = await getToken()
  const res = await fetch(withSubject(url), { method: "POST", headers: { Authorization: `Bearer ${token}` } })
  const j = await res.json().catch(() => ({}))
  return { res, j }
}

export function DeliverPanel({ boardName, refreshKey, primaryBtn, secondaryBtn }: {
  boardName: string | null
  refreshKey: number
  primaryBtn: React.CSSProperties
  secondaryBtn: React.CSSProperties
}) {
  const [state, setState] = useState<State | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const who = boardName ?? "the client"

  const load = useCallback(async () => {
    try {
      const res = await authFetch("/api/network/deliver")
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j?.ok) throw new Error(j?.error || `Could not load delivery (${res.status})`)
      setState({ messages: j.messages, delivery: j.delivery })
    } catch (e: any) {
      setErr(e?.message || String(e))
    }
  }, [])
  useEffect(() => { void load() }, [load, refreshKey])

  async function act(url: string, confirmText: string) {
    if (!window.confirm(confirmText)) return
    setBusy(true); setErr(null)
    try {
      const { res, j } = await post(url)
      if (j?.delivery) setState((s) => ({ messages: s?.messages ?? 0, delivery: j.delivery }))
      if (!res.ok || !j?.ok) throw new Error(j?.error || `Failed (${res.status})`)
    } catch (e: any) {
      setErr(e?.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  const d = state?.delivery ?? null
  const delivered = Boolean(d?.delivered_at)
  const blocked = state !== null && state.messages === 0 && !delivered

  return (
    <div style={{ ...card, marginTop: 12, padding: "14px 16px", borderColor: T.BORDER_SOFT }}>
      <div style={{ ...eyebrow, color: T.MUTED, marginBottom: 8 }}>Deliver campaign</div>

      {!state && !err && <div style={{ color: T.MUTED, fontSize: 13 }}>Loading…</div>}

      {state && !delivered && (
        <>
          <p style={{ color: T.MUTED, fontSize: 13, margin: "0 0 12px" }}>
            Copies the &quot;Cold Networking with SIGNAL&quot; guide into {who}&apos;s Networking folder in Drive,
            shows it in their library, and emails them that their contacts and pre-written messages are loaded in SIGNAL.
          </p>
          {blocked && (
            <div style={{ color: T.TEXT, fontSize: 13, fontWeight: 700, margin: "0 0 12px" }}>
              Deliver is off: this board has no message library yet. Import the client networking workbook with its
              Messages tab first, so the contacts open with their pre-written messages.
            </div>
          )}
          <button
            onClick={() => act("/api/network/deliver", `Deliver the networking campaign to ${who}? This emails them.`)}
            disabled={busy || blocked}
            style={{ ...primaryBtn, opacity: busy || blocked ? 0.5 : 1, cursor: blocked ? "not-allowed" : "pointer" }}
          >
            {busy ? "Delivering…" : "Deliver campaign"}
          </button>
          {!blocked && (
            <span style={{ color: T.MUTED, fontSize: 12, marginLeft: 12 }}>
              {state.messages} pre-written message{state.messages === 1 ? "" : "s"} in the library.
            </span>
          )}
        </>
      )}

      {state && delivered && d && (
        <div>
          <div style={{ color: T.TEXT, fontSize: 14, fontWeight: 800 }}>
            Delivered {new Date(d.delivered_at!).toLocaleDateString()}. {who} can see the guide in their library.
          </div>
          <div style={{ marginTop: 8, fontSize: 13 }}>
            {d.client_email_sent_at ? (
              <span style={{ color: T.MUTED }}>
                Email sent{d.client_email_to ? ` to ${d.client_email_to}` : ""}
                {(d.client_email_sent_count ?? 0) > 1 ? ` · ${d.client_email_sent_count} times` : ""}.
              </span>
            ) : (
              <span style={{ color: T.TEXT, fontWeight: 700 }}>
                Delivered, but the client has not been emailed{d.client_email_error ? `: ${d.client_email_error}` : "."}
              </span>
            )}
          </div>
          <div style={{ display: "flex", gap: 12, alignItems: "center", marginTop: 12, flexWrap: "wrap" }}>
            {d.drive_file_url && (
              <a href={d.drive_file_url} target="_blank" rel="noreferrer" style={{ ...secondaryBtn, textDecoration: "none" }}>
                Open the guide ↗
              </a>
            )}
            <button
              onClick={() => act("/api/network/deliver/resend", `Send ${who} another email about this campaign?`)}
              disabled={busy}
              style={{ ...secondaryBtn, opacity: busy ? 0.6 : 1 }}
            >
              {busy ? "Sending…" : "Re-send email"}
            </button>
          </div>
        </div>
      )}

      {d?.error && !delivered && (
        <div style={{ color: T.MUTED, fontSize: 12, marginTop: 10 }}>Last attempt stopped at: {d.error}</div>
      )}
      {err && (
        <div style={{ ...card, marginTop: 12, padding: 12, background: T.ERROR_BG, borderColor: "rgba(255,120,120,0.35)", color: T.ERROR, fontSize: 13 }}>
          {err}
        </div>
      )}
    </div>
  )
}
