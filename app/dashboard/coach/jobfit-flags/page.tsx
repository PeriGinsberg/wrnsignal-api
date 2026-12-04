"use client"

// JobFit Flags. Source-a-Job results a coach flagged as wrong. Nothing here
// reached the client. Peri works the list: re-run a flag after a fix, mark its
// status, and send the job to the client from here when the result is right.
// Every coach in the practice sees every flag (Erin sees Peri's and the reverse).

import { useEffect, useState, useCallback } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { getSupabaseBrowser } from "../../../../lib/supabase-browser"
import { T, card, eyebrow, input, btnPrimary, btnSecondary } from "../../../../lib/dashboard-theme"
import { BackToDashboard } from "../BackToDashboard"
import { LoadingShell } from "../LoadingShell"

type Status = "new" | "working" | "fixed" | "not_a_bug"
const STATUS_LABEL: Record<Status, string> = {
  new: "New",
  working: "Working on it",
  fixed: "Fixed",
  not_a_bug: "Not a bug",
}

type Flag = {
  id: string
  flag_number: number
  client_profile_id: string
  client_name: string
  flagged_by_name: string
  persona_id: string | null
  job_title: string
  company_name: string
  job_url: string | null
  decision: string | null
  score: number | null
  note: string | null
  status: Status
  rerun_at: string | null
  latest_decision: string | null
  latest_score: number | null
  sent_at: string | null
  created_at: string
}

type Filter = "open" | "all" | "fixed" | "not_a_bug"
const FILTERS: { key: Filter; label: string }[] = [
  { key: "open", label: "Open" },
  { key: "fixed", label: "Fixed" },
  { key: "not_a_bug", label: "Not a bug" },
  { key: "all", label: "All" },
]

const DECISION_COLOR: Record<string, string> = {
  "Priority Apply": T.SUCCESS,
  Apply: T.SUCCESS,
  Review: T.INK_EMPHASIS,
  Pass: T.ERROR,
}

function shortDate(iso: string | null): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
}

async function getToken() {
  const { data: { session } } = await getSupabaseBrowser().auth.getSession()
  if (session?.access_token) return session.access_token
  return sessionStorage.getItem("signal_handoff_token")
}

async function authFetch(url: string, init: RequestInit = {}) {
  const token = await getToken()
  return fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(init.headers || {}) },
  })
}

function Result({ decision, score }: { decision: string | null; score: number | null }) {
  if (!decision && score == null) return <span style={{ color: T.DIM }}>none</span>
  return (
    <span>
      <span style={{ color: DECISION_COLOR[decision || ""] || T.TEXT, fontWeight: 900 }}>{decision || "?"}</span>
      {score != null && <span style={{ color: T.DIM }}> / {score}</span>}
    </span>
  )
}

export default function JobfitFlagsPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const focusId = searchParams.get("flag")

  const [flags, setFlags] = useState<Flag[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [forbidden, setForbidden] = useState(false)
  const [filter, setFilter] = useState<Filter>("open")
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState("")

  const load = useCallback(async () => {
    const res = await authFetch("/api/coach/jobfit-flags")
    if (res.status === 403) { setForbidden(true); setLoading(false); return }
    if (res.ok) {
      const j = await res.json()
      setFlags(j.flags || [])
    }
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  // From the email link: show the flag even if it is closed, and scroll to it.
  useEffect(() => {
    if (!focusId || !flags) return
    const f = flags.find((x) => x.id === focusId)
    if (f && (f.status === "fixed" || f.status === "not_a_bug")) setFilter("all")
    setTimeout(() => document.getElementById(`flag-${focusId}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 50)
  }, [focusId, flags])

  async function setStatus(f: Flag, status: Status) {
    setBusy(f.id); setError("")
    const res = await authFetch(`/api/coach/jobfit-flags/${f.id}`, { method: "PATCH", body: JSON.stringify({ status }) })
    if (!res.ok) setError("Could not update the status.")
    else setFlags((cur) => (cur || []).map((x) => (x.id === f.id ? { ...x, status } : x)))
    setBusy(null)
  }

  // Score the flagged job again with today's engine. Nothing is saved for the
  // client; only the flag's latest result is updated.
  async function rerun(f: Flag) {
    setBusy(f.id); setError("")
    try {
      const fr = await authFetch(`/api/coach/jobfit-flags/${f.id}`)
      const full = (await fr.json())?.flag
      if (!full) throw new Error("Could not load the flag.")
      if (!full.persona_id) throw new Error("This flag has no persona saved, so it cannot be re-run here. Use Send to client.")
      const payload: Record<string, unknown> = {
        client_profile_id: full.client_profile_id,
        persona_id: full.persona_id,
        company_name: full.company_name,
        job_title: full.job_title,
        job_description: full.job_description,
        job_url: full.job_url,
        dry_run: true,
      }
      let res = await authFetch("/api/coach/recommend-job", { method: "POST", body: JSON.stringify(payload) })
      let j = await res.json()
      // The coach already accepted this posting text when they ran it the first time.
      if (res.ok && j.needs_confirmation) {
        res = await authFetch("/api/coach/recommend-job", {
          method: "POST",
          body: JSON.stringify({ ...payload, confirmed_job_text: j.isolation?.text ?? full.job_description }),
        })
        j = await res.json()
      }
      if (!res.ok) throw new Error(j.error || "Re-run failed.")
      const result = j.jobfit || j
      const pr = await authFetch(`/api/coach/jobfit-flags/${f.id}`, {
        method: "PATCH",
        body: JSON.stringify({ latest_result_json: result }),
      })
      if (!pr.ok) throw new Error("Re-ran, but could not save the result.")
      setFlags((cur) => (cur || []).map((x) => (x.id === f.id
        ? { ...x, latest_decision: result.decision ?? null, latest_score: result.score ?? null, rerun_at: new Date().toISOString() }
        : x)))
    } catch (e: any) {
      setError(e?.message || "Re-run failed.")
    }
    setBusy(null)
  }

  function sendToClient(f: Flag) {
    router.push(`/dashboard/coach/clients/${f.client_profile_id}?tab=source&flag=${f.id}`)
  }

  if (loading) return (<div><BackToDashboard /><LoadingShell /></div>)

  if (forbidden) return (
    <div>
      <BackToDashboard />
      <div style={{ ...card, padding: 40, maxWidth: 480, textAlign: "center" }}>
        <div style={{ ...eyebrow, color: T.ERROR, marginBottom: 12 }}>ACCESS DENIED</div>
        <p style={{ color: T.TEXT, fontSize: 15, fontWeight: 900 }}>Coach access required</p>
      </div>
    </div>
  )

  const all = flags || []
  const shown = all.filter((f) =>
    filter === "all" ? true
      : filter === "open" ? f.status === "new" || f.status === "working"
        : f.status === filter)
  const openCount = all.filter((f) => f.status === "new" || f.status === "working").length

  return (
    <div>
      <BackToDashboard />
      <h1 style={{ fontSize: 24, fontWeight: 500, letterSpacing: -0.5, color: T.TEXT, margin: 0 }}>
        JobFit Flags <span style={{ color: T.DIM, fontWeight: 400, fontSize: 18 }}>({openCount} open)</span>
      </h1>
      <p style={{ fontSize: 13, color: T.MUTED, marginTop: 8, marginBottom: 16 }}>
        Results a coach flagged from Source a Job. None of these reached the client.
      </p>

      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {FILTERS.map((x) => (
          <button
            key={x.key}
            onClick={() => setFilter(x.key)}
            style={{
              borderRadius: 999, padding: "5px 12px", fontSize: 12, fontWeight: 700, cursor: "pointer",
              border: `1px solid ${filter === x.key ? T.INK_EMPHASIS : T.BORDER_SOFT}`,
              background: "transparent",
              color: filter === x.key ? T.INK_EMPHASIS : T.TEXT,
            }}
          >
            {x.label}
          </button>
        ))}
      </div>

      {error && <p style={{ color: T.ERROR, fontSize: 13, marginBottom: 12 }}>{error}</p>}

      {shown.length === 0 && (
        <div style={{ ...card, padding: 24, color: T.MUTED, fontSize: 14 }}>No flags here.</div>
      )}

      {shown.map((f) => (
        <div
          key={f.id}
          id={`flag-${f.id}`}
          style={{ ...card, padding: 18, marginBottom: 12, ...(f.id === focusId ? { borderColor: T.INK_EMPHASIS } : {}) }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 15, fontWeight: 900, color: T.TEXT }}>
                <span style={{ color: T.INK_EMPHASIS }}>#{f.flag_number}</span> {f.job_title} <span style={{ fontWeight: 400, color: T.MUTED }}>at</span> {f.company_name}
              </div>
              <div style={{ fontSize: 13, color: T.MUTED, marginTop: 4 }}>
                For {f.client_name} · flagged by {f.flagged_by_name} · {shortDate(f.created_at)}
              </div>
              {f.job_url && (
                <div style={{ fontSize: 13, marginTop: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <a href={f.job_url} target="_blank" rel="noopener noreferrer" style={{ color: T.INK_EMPHASIS }}>
                    Open posting
                  </a>{" "}
                  <span style={{ color: T.DIM }}>{f.job_url}</span>
                </div>
              )}
            </div>
            <select
              value={f.status}
              disabled={busy === f.id}
              onChange={(e) => setStatus(f, e.target.value as Status)}
              style={{ ...input, width: "auto", fontSize: 13, padding: "6px 8px", height: 34 }}
            >
              {(Object.keys(STATUS_LABEL) as Status[]).map((s) => (
                <option key={s} value={s}>{STATUS_LABEL[s]}</option>
              ))}
            </select>
          </div>

          <div style={{ display: "flex", gap: 24, fontSize: 13, marginTop: 12, flexWrap: "wrap" }}>
            <div><span style={{ color: T.MUTED }}>When flagged: </span><Result decision={f.decision} score={f.score} /></div>
            {f.rerun_at && (
              <div>
                <span style={{ color: T.MUTED }}>Re-run {shortDate(f.rerun_at)}: </span>
                <Result decision={f.latest_decision} score={f.latest_score} />
              </div>
            )}
            {f.sent_at && <div style={{ color: T.SUCCESS }}>Sent to client {shortDate(f.sent_at)}</div>}
          </div>

          {f.note && (
            <div style={{ fontSize: 14, color: T.TEXT, marginTop: 10, whiteSpace: "pre-wrap", lineHeight: 1.5 }}>{f.note}</div>
          )}

          <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
            <button
              onClick={() => rerun(f)}
              disabled={busy === f.id}
              style={{ ...btnSecondary, fontSize: 13, opacity: busy === f.id ? 0.5 : 1 }}
            >
              {busy === f.id ? "Working..." : "Re-run"}
            </button>
            <button
              onClick={() => sendToClient(f)}
              disabled={busy === f.id}
              style={{ ...btnPrimary, fontSize: 13 }}
            >
              Send to client
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
