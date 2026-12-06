"use client"

// Networking push from the Intel company page: pick a client and put a shared
// contact (with its company), or only the company, on that client's networking
// board. Data: POST /api/coach/intel/push (lib/intel/push.ts). 2-in-90 is warn
// only: at the limit the panel shows who has the contact and when it frees up,
// and "Push anyway" sends the push again with confirm.

import { useEffect, useState } from "react"
import { btnPrimary, btnSecondary, fieldWrap, selectDark, selectDarkOption } from "../../../../../lib/dashboard-theme"
import { TYPE } from "../../../../../lib/theme/surfaces"
import { authFetch } from "../../_tasks/taskClient"
import { SlideInPanel } from "../../../../../components/ui/SlideInPanel"
import type { GiveWarning } from "../../../../../lib/intel/push"
import { GIVE_LIMIT, GIVE_WINDOW_DAYS } from "../../../../../lib/intel/view"
import { blueLabel, callout, fmtDate, WRN } from "../ui"

export type PushTarget = { kind: "contact" | "company"; id: string; name: string; company?: string }
type Client = { client_profile_id: string; name: string | null; email: string | null }

export function PushPanel({ target, onClose, onPushed }: { target: PushTarget | null; onClose: () => void; onPushed: (note: string) => void }) {
  const [clients, setClients] = useState<Client[] | null>(null)
  const [pick, setPick] = useState("")
  const [busy, setBusy] = useState(false)
  const [warning, setWarning] = useState<GiveWarning | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => { setPick(""); setWarning(null); setErr(null) }, [target])
  useEffect(() => {
    if (!target || clients) return
    ;(async () => {
      const r = await authFetch("/api/coach/clients").catch(() => null)
      const j = await r?.json().catch(() => null)
      const list: Client[] = (j?.clients ?? []).filter((c: Client) => c.client_profile_id)
      setClients(list.sort((a, b) => (a.name || a.email || "").localeCompare(b.name || b.email || "")))
    })()
  }, [target, clients])

  const who = (id: string) => { const c = clients?.find((x) => x.client_profile_id === id); return c?.name || c?.email || "the client" }

  async function push(confirm: boolean) {
    if (!target || !pick) return
    setBusy(true); setErr(null)
    try {
      const body = target.kind === "contact"
        ? { kind: "contact", contactId: target.id, clientProfileId: pick, confirm }
        : { kind: "company", companyId: target.id, clientProfileId: pick }
      const r = await authFetch("/api/coach/intel/push", { method: "POST", body: JSON.stringify(body) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.ok) throw new Error(j?.error || `HTTP ${r.status}`)
      if (j.status === "needs_confirm") { setWarning(j.warning); return }
      const client = who(pick)
      onPushed(target.kind === "company"
        ? (j.status === "added" ? `${target.name} added to ${client}'s networking board.` : `${target.name} is already on ${client}'s networking board.`)
        : j.status === "already" ? `${target.name} is already on ${client}'s networking board. No give recorded.`
        : `${target.name} pushed to ${client}'s networking board${j.companyCreated && target.company ? `, with ${target.company}` : ""}. Give recorded${j.overLimit ? " (over the 2-in-90 limit, confirmed)" : ""}.`)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const solidNavy = { ...btnPrimary, background: WRN.navy, color: "#FFFFFF", border: "none", width: "100%", opacity: pick && !busy ? 1 : 0.55, cursor: pick && !busy ? "pointer" : "not-allowed" }
  return (
    <SlideInPanel open={!!target} onClose={onClose} title={target ? (target.kind === "contact" ? `Push ${target.name}` : `Push ${target.name}`) : ""}>
      {target && (
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "16px 24px 24px", display: "grid", gridAutoRows: "max-content", gap: 16, color: WRN.navy }}>
          <p style={{ margin: 0, fontSize: TYPE.secondary }}>
            {target.kind === "contact"
              ? <>Adds {target.name}{target.company ? <>, and {target.company} if it is missing,</> : null} to the client&apos;s networking board as added by a coach, and records the give now.</>
              : <>Adds {target.name} to the client&apos;s networking board, with no contacts.</>}
          </p>
          <label style={fieldWrap}>
            <span style={blueLabel}>Client</span>
            <select style={selectDark} value={pick} onChange={(e) => { setPick(e.target.value); setWarning(null); setErr(null) }} disabled={!clients}>
              <option style={selectDarkOption} value="">{clients ? "Choose a client…" : "Loading clients…"}</option>
              {(clients ?? []).map((c) => <option key={c.client_profile_id} style={selectDarkOption} value={c.client_profile_id}>{c.name || c.email}</option>)}
            </select>
          </label>

          {warning ? (
            <div role="alert" style={{ ...callout, overflow: "visible", padding: 14, borderLeft: `4px solid ${WRN.orange}`, display: "grid", gap: 8 }}>
              <b>{warning.contact} already went to {warning.recent} clients in the last {GIVE_WINDOW_DAYS} days.</b>
              <span style={{ fontSize: TYPE.secondary }}>The limit is {GIVE_LIMIT} in {GIVE_WINDOW_DAYS} days.{warning.freeOn ? ` Free again on ${fmtDate(warning.freeOn)}.` : ""}</span>
              <div style={{ display: "grid", gap: 2, fontSize: TYPE.secondary }}>
                {warning.holders.map((h, i) => <span key={i}>{h.client} <span style={{ color: WRN.muted }}>· {fmtDate(h.given_at)}</span></span>)}
              </div>
              <div style={{ display: "flex", gap: 8, marginTop: 4 }}>
                <button type="button" style={{ ...solidNavy, flex: 1, width: "auto" }} disabled={busy} onClick={() => push(true)}>Push anyway</button>
                <button type="button" style={btnSecondary} onClick={() => setWarning(null)}>Cancel</button>
              </div>
            </div>
          ) : (
            <button type="button" style={solidNavy} disabled={!pick || busy} onClick={() => push(false)}>
              {busy ? "Pushing…" : target.kind === "contact" ? "Push to client" : "Push company"}
            </button>
          )}
          {err && <div role="alert" style={{ color: "#C0322F", fontSize: TYPE.secondary }}>Could not push: {err}</div>}
        </div>
      )}
    </SlideInPanel>
  )
}
