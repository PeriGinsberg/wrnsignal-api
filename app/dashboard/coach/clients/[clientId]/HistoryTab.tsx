"use client"

// History: a read-only, newest-first timeline of the relationship's business
// events (coach_client_events). Shared by the linked-client page (tab) and the
// prospect detail page (section); both pass coach_clients.id directly. Read API:
//   GET /api/coach/coach-clients/[ccId]/events
//   → [{ event_type, actor_profile_id, context, created_at }] newest-first.
//
// Quiet and scannable: a record to read, not a dashboard. Read-only: no actions.
// Log-forward, so older relationships legitimately start empty (not an error).
//
// getToken/authFetch inlined per the coach-route client convention (same pair as
// EngagementsTab / NotesTab).

import { useCallback, useEffect, useState } from "react"
import { SPACE, TYPE } from "../../../../../lib/theme/surfaces"
import { T, btnSecondary } from "../../../../../lib/dashboard-theme"
import { getSupabaseBrowser } from "../../../../../lib/supabase-browser"
import type { CoachClientEventType } from "../../../../../lib/coach/clientEventTypes"

export type CoachClientEvent = {
  event_type: string
  actor_profile_id: string | null
  actor_name: string | null
  actor_is_system: boolean
  context: Record<string, any> | null
  created_at: string
}

/**
 * Who or what did it.
 *
 * A null actor means nothing chose this: a rule fired, a job ran, a webhook
 * landed. That is SIGNAL, and the timeline says so by name rather than
 * "System", because a coach reading their own history should see the product
 * they use and not a category of software.
 *
 * Never null. An event with an actor we cannot name still has to say who: an
 * unattributed line in an audit trail is the one thing it must not have.
 */
export function actorLabel(e: CoachClientEvent): string {
  if (e.actor_is_system) return "SIGNAL"
  return e.actor_name || "SIGNAL"
}

// event_type (+ context) → a readable line. Falls back to the raw type for any
// future event the UI doesn't have copy for yet.
/**
 * EVERY event type needs wording. The map is exhaustive over the union, so
 * adding a type to COACH_CLIENT_EVENT_TYPES without a line here fails the
 * typecheck rather than shipping: `account_created` reached production with no
 * case and rendered to coaches as the literal string "account_created".
 */
/** A stored YYYY-MM-DD as "Oct 9, 2026". Noon UTC, so no timezone moves the day. */
function historyDay(d: unknown): string | null {
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
}

export const LABELS: Record<CoachClientEventType, (e: CoachClientEvent) => string> = {
  prospect_created: (e) => e.context?.via === "calendly" ? "Prospect created from a Calendly booking" : "Prospect created",
  stage_changed: (e) => {
    const stage = e.context?.stage_label ?? e.context?.stage_key
    return stage ? `Moved to stage: ${stage}` : "Moved to a new stage"
  },
  stage_moved_back: (e) => {
    const to = e.context?.stage_label ?? e.context?.stage_key
    const from = e.context?.from_stage_label ?? e.context?.from_stage_key
    if (to && from) return `Moved back from ${from} to ${to}`
    return to ? `Moved back to stage: ${to}` : "Moved back a stage"
  },
  // The reason, its detail and the notes are the record of why; reopening
  // clears them on the prospect, so this line is where they stay.
  prospect_lost: (e) => {
    const reason = e.context?.reason === "other" && e.context?.detail
      ? `Other: ${e.context.detail}`
      : e.context?.reason_label ?? "no reason given"
    const t = `Marked lost (${reason})`
    return e.context?.notes ? `${t}. ${e.context.notes}` : t
  },
  prospect_reopened: (e) =>
    e.context?.previous_reason_label ? `Reopened (was lost: ${e.context.previous_reason_label})` : "Reopened",
  // From Calendly the line says so and carries the time; a reschedule names
  // the date it moved from.
  consult_booked: (e) => {
    const when = historyDay(e.context?.date)
    const from = historyDay(e.context?.from_date)
    const where = e.context?.via === "calendly" ? " on Calendly" : ""
    const time = e.context?.time_label ? ` (${e.context.time_label})` : ""
    if (e.context?.rescheduled) {
      if (from && when) return `Consult rescheduled${where} from ${from} to ${when}${time}`
      return when ? `Consult rescheduled${where} for ${when}${time}` : `Consult rescheduled${where}`
    }
    return when ? `Consult booked${where} for ${when}${time}` : `Consult booked${where}`
  },
  sow_sent: (e) => {
    const name = e.context?.name ? ` for ${e.context.name}` : ""
    const to = e.context?.to ? ` to ${e.context.to}` : ""
    const cc = e.context?.cc ? ` (cc ${e.context.cc})` : ""
    return `${Number(e.context?.send) > 1 ? "SOW re-sent" : "SOW sent"}${name}${to}${cc}`
  },
  sow_accepted: (e) => {
    const who = e.context?.accepted_name ? ` by ${e.context.accepted_name}` : ""
    const name = e.context?.name ? ` (${e.context.name})` : ""
    return `SOW accepted${who}${name}: Let's Go${e.context?.changed_after_send ? ". The package had changed since it was sent" : ""}`
  },
  workspace_created: (e) => e.context?.name ? `Drive workspace created: ${e.context.name}` : "Drive workspace created",
  workspace_shared: (e) => e.context?.email ? `Drive workspace shared with ${e.context.email}` : "Drive workspace shared",
  welcome_email_sent: (e) => {
    const to = e.context?.to ? ` to ${e.context.to}` : ""
    const cc = e.context?.cc ? ` (cc ${e.context.cc})` : ""
    const which = e.context?.template ? `: ${e.context.template}` : ""
    return `Welcome email sent${to}${cc}${which}`
  },
  welcome_email_skipped: (e) => e.context?.task ? `Welcome task "${e.context.task}" released without an email` : "Welcome task released without an email",
  release_email_sent: (e) => {
    const to = e.context?.to ? ` to ${e.context.to}` : ""
    return e.context?.task ? `Email sent${to} and "${e.context.task}" released` : `Release email sent${to}`
  },
  sow_withdrawn: (e) => {
    const name = e.context?.name ? ` for ${e.context.name}` : ""
    return e.context?.replaced_by ? `SOW${name} withdrawn: the ${e.context.replaced_by} SOW was sent instead` : `SOW${name} withdrawn`
  },
  plan_changed: (e) => {
    const c = e.context ?? {}
    const task = c.task ? `"${c.task}"` : "A task"
    const where = c.deliverable ? ` (${c.deliverable})` : ""
    switch (c.action) {
      case "task_state": {
        const why = c.auto ? `, ${c.reason ?? "automatically"}` : c.by_client ? ", by the client" : ""
        return `Task ${task}${where}: ${c.from_label ?? c.from} to ${c.to_label ?? c.to}${why}`
      }
      case "task_added": return `Task ${task} added${where}`
      case "task_removed": return `Task ${task} removed${where}`
      case "task_assigned": return `Task ${task}${where} reassigned`
      case "task_due": return c.due_date ? `Task ${task}${where} due ${historyDay(c.due_date) ?? c.due_date}` : `Task ${task}${where}: due date cleared`
      case "task_details": return `Task ${task}${where} details updated`
      case "tasks_reordered": return `Tasks reordered in ${c.deliverable ?? "a deliverable"}`
      case "deliverable_added": return `Deliverable "${c.deliverable}" added to the plan`
      case "deliverable_removed": return `Deliverable "${c.deliverable}" removed from the plan`
      case "deliverable_not_needed": return `Deliverable "${c.deliverable}" marked Not needed`
      case "deliverable_restored": return `Deliverable "${c.deliverable}" restored`
      default: return "Plan changed"
    }
  },
  phase_status_changed: (e) => {
    const phase = e.context?.phase_label ?? "A phase"
    const to = e.context?.to_label ?? e.context?.to ?? "a new status"
    const from = e.context?.from_label ? ` from ${e.context.from_label}` : ""
    const why = e.context?.auto ? " (a task started)" : ""
    return `Phase ${phase}: moved${from} to ${to}${why}`
  },
  consult_cancelled: (e) => {
    const who = e.context?.canceled_by === "host" ? " by you" : ""
    const where = e.context?.via === "calendly" ? " on Calendly" : ""
    const when = e.context?.time_label ? ` (was ${e.context.time_label})` : ""
    const reason = e.context?.reason ? `. Reason: ${e.context.reason}` : ""
    return `Consult cancelled${where}${who}${when}${reason}`
  },
  session_booked: (e) => {
    const c = e.context ?? {}
    const session = c.session ?? "Session"
    const time = c.time_label ? ` for ${c.time_label}` : ""
    const due = historyDay(c.prep_due)
    if (c.rescheduled) {
      return `${session} rescheduled on Calendly${time}${c.prep_task && due ? `. "${c.prep_task}" now due ${due}` : due ? `. Prep now due ${due}` : ""}`
    }
    if (c.matched) {
      const book = c.book_task ? ` "${c.book_task}" done;` : ""
      return `${session} booked on Calendly${time}.${book} "${c.prep_task}" due ${due ?? c.prep_due}`
    }
    return `${session} booked on Calendly${time}. ${c.why ? `Not matched in the plan (${c.why}): ` : ""}"${c.todo_title}" added to your To-Do${due ? `, due ${due}` : ""}`
  },
  session_cancelled: (e) => {
    const c = e.context ?? {}
    const session = c.session ?? "Session"
    const who = c.canceled_by === "host" ? " by you" : ""
    const when = c.time_label ? ` (was ${c.time_label})` : ""
    const reason = c.reason ? `. Reason: ${c.reason}` : ""
    const head = `${session} cancelled on Calendly${who}${when}${reason}`
    if (c.already_ran) return `${head}. The session had already run, so the plan is unchanged`
    const parts = [
      c.book_task ? `"${c.book_task}" back to Waiting on client` : null,
      c.prep_task ? `"${c.prep_task}" back to Upcoming` : null,
      c.prep_kept_done ? "prep already done, kept" : null,
      c.todo_cancelled ? "prep task removed from your To-Do" : null,
    ].filter(Boolean)
    return parts.length ? `${head}. ${parts.join("; ")}` : head
  },
  consult_saved: (e) => {
    const n = Array.isArray(e.context?.changed) ? e.context.changed.length : 0
    return n > 0 ? `Consult saved, ${n} field${n === 1 ? "" : "s"} updated` : "Consult saved"
  },
  consult_completed: (e) => {
    const parts = [e.context?.package_name ? `package: ${e.context.package_name}` : null,
      e.context?.minutes != null ? `${e.context.minutes} min` : null].filter(Boolean)
    return parts.length ? `Consult complete (${parts.join(", ")})` : "Consult complete"
  },
  consult_no_show: () => "Consult no-show",
  booking_form_submitted: (e) => {
    const again = e.context?.matched_existing ? " (updated this record)" : ""
    if (e.context?.submitted_by === "parent") {
      return `Form submitted by parent${e.context?.submitter_name ? ` (${e.context.submitter_name})` : ""}${again}`
    }
    return `Booking form submitted${again}`
  },
  converted_to_client: () => "Converted to client",
  proposal_sent: () => "Proposal sent",
  proposal_approved: () => "Proposal approved",
  proposal_declined: () => "Proposal declined",
  engagement_attached: () => "Engagement attached",
  engagement_detached: () => "Engagement detached",
  // The actor's name now says who completed it, so the line no longer has to.
  activity_completed: () => "Activity completed",
  invite_sent: () => "SIGNAL invite sent",
  invite_accepted: () => "Invite accepted",
  account_created: () => "Account created",
  workbook_created: () => "Workbook created",
  workbook_shared: () => "Workbook shared",
  job_deleted: (e) => {
    const job = [e.context?.title, e.context?.company].filter(Boolean).join(" at ")
    return job ? `Job removed from tracker: ${job}` : "Job removed from tracker"
  },
  contact_requested: (e) => {
    const job = [e.context?.title, e.context?.company].filter(Boolean).join(" at ")
    return job ? `Contact requested for ${job}` : "Contact requested"
  },
  contact_request_fulfilled: (e) => {
    const who = e.context?.contact ? `${e.context.contact} at ${e.context?.company ?? "the company"}` : e.context?.company
    return who ? `Contact added and client notified: ${who}` : "Contact added and client notified"
  },
  contact_request_closed: (e) => {
    const job = [e.context?.title, e.context?.company].filter(Boolean).join(" at ")
    return job ? `Contact request closed: ${job}` : "Contact request closed"
  },
  workbook_sent_for_review: (e) => {
    const n = Number(e.context?.open_questions ?? 0)
    return n > 0 ? `Workbook sent for review, ${n} question${n === 1 ? "" : "s"}` : "Workbook sent for review"
  },
  workbook_returned: () => "Workbook returned with comments",
  homework_complete: (e) =>
    e.context?.session ? `Session ${e.context.session} homework marked complete` : "Homework marked complete",
  homework_webhook_failed: () => "Homework notification to GoHighLevel failed",

  practice_round_sent: (e) => {
    const n = Number(e.context?.questions ?? 0)
    return n > 0 ? `Practice round sent, ${n} question${n === 1 ? "" : "s"}` : "Practice round sent"
  },
  practice_feedback_sent: (e) => {
    const n = Number(e.context?.questions ?? 0)
    return n > 0 ? `Practice feedback sent on ${n} answer${n === 1 ? "" : "s"}` : "Practice feedback sent"
  },
  practice_round_submitted: (e) => {
    const n = Number(e.context?.questions ?? 0)
    return n > 0 ? `Practice round recorded, ${n} answer${n === 1 ? "" : "s"}` : "Practice round recorded"
  },

  campaign_brief_submitted: (e) =>
    e.context?.name ? `Campaign brief submitted: ${e.context.name}` : "Campaign brief submitted",
  // The title is the task. Without it the line says an unnamed something
  // happened, which is the shape of an audit trail nobody reads.
  task_created: (e) => `Task created: ${e.context?.title ?? "untitled"}`,
  task_completed: (e) => {
    const t = `Task completed: ${e.context?.title ?? "untitled"}`
    if (e.context?.decision === "approve") return `${t} (approved)`
    if (e.context?.decision === "request_changes") return `${t} (changes requested)`
    return t
  },
  // THE NOTE IS THE POINT of a reopen. Request Changes sends work back, and
  // the reason is what the next person needs; a timeline saying only that it
  // came back makes them go and ask.
  task_reopened: (e) => {
    const t = `Task reopened: ${e.context?.title ?? "untitled"}`
    return e.context?.note ? `${t}: ${e.context.note}` : t
  },
  task_reassigned: (e) =>
    e.context?.to_name
      ? `Task reassigned to ${e.context.to_name}: ${e.context?.title ?? "untitled"}`
      : `Task reassigned: ${e.context?.title ?? "untitled"}`,
  networking_plan_generated: () => "Networking plan generated",
  networking_plan_shared: () => "Networking plan shared with client",
  networking_campaign_delivered: () => "Networking campaign delivered",
  client_email_sent: (e) =>
    e.context?.to ? `Email sent to ${e.context.to}: ${e.context?.subject ?? "networking plan"}`
      : `Email sent: ${e.context?.subject ?? "networking plan"}`,
}

export function describe(e: CoachClientEvent): string {
  const name = typeof e.context?.name === "string" ? e.context.name
    : typeof e.context?.title === "string" ? e.context.title
    : null
  const label = LABELS[e.event_type as CoachClientEventType]
  // An event type the server knows and this build does not: show the raw type
  // rather than nothing, so it is visibly wrong instead of silently missing.
  const text = label ? label(e) : e.event_type
  // The suffix exists to name the subject of an event whose label is generic
  // ("Workbook created · Session 1"). The task lines name it themselves,
  // because a reopen has to read "Task reopened: Build - the reason" rather
  // than pushing the title past the reason. Appending anyway printed the title
  // twice, so a label that already said it wins.
  return name && !text.includes(name) ? `${text} · ${name}` : text
}

// THE DATE AND THE TIME ARE SHOWN, not hidden in a tooltip.
//
// This used to render "3 days ago" with the real datetime on hover. Relative
// time reads well on a feed and badly on a record: "was the email before or
// after the share" is the question an audit trail is opened to answer, and two
// lines both saying "3 days ago" cannot answer it. A tooltip cannot be read on
// a phone at all.
function relTime(iso: string): string {
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return ""
  const sec = Math.max(0, Math.floor((Date.now() - t) / 1000))
  if (sec < 60) return "just now"
  // Walk up the units, dividing as we cross each threshold.
  let val = Math.floor(sec / 60)
  let label = "minute"
  const steps: [number, string][] = [[60, "hour"], [24, "day"], [30, "month"], [12, "year"]]
  for (const [factor, next] of steps) {
    if (val < factor) break
    val = Math.floor(val / factor)
    label = next
  }
  return `${val} ${label}${val === 1 ? "" : "s"} ago`
}
function exactTime(iso: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString()
}

/** "25 Sep 2026, 11:59 AM" in the reader's own timezone. */
export function stamp(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleString(undefined, {
    day: "numeric", month: "short", year: "numeric",
    hour: "numeric", minute: "2-digit",
  })
}

// ── Auth (same inline pattern as EngagementsTab) ──
async function getToken(): Promise<string | null> {
  const { data: { session } } = await getSupabaseBrowser().auth.getSession()
  if (session?.access_token) return session.access_token
  return sessionStorage.getItem("signal_handoff_token")
}
async function authFetch(url: string, opts: RequestInit = {}): Promise<Response> {
  const token = await getToken()
  return fetch(url, {
    ...opts,
    headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` },
  })
}

/** How many entries History shows before "Show all". Newest first. */
export const HISTORY_PREVIEW = 5

export function HistoryTab({ coachClientId }: { coachClientId: string | null }) {
  const [events, setEvents] = useState<CoachClientEvent[]>([])
  // The newest few on load; the full timeline on request.
  const [expanded, setExpanded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!coachClientId) { setLoading(false); setEvents([]); return } // benign empty
    setLoading(true)
    setLoadError(null)
    try {
      const res = await authFetch(`/api/coach/coach-clients/${coachClientId}/events`)
      const j = await res.json().catch(() => ({}))
      if (!res.ok || !j?.ok) {
        setLoadError(j?.error || `Couldn't load history (${res.status})`)
        return
      }
      setEvents(j.events || [])
    } catch {
      setLoadError("Network error. Try again.")
    } finally {
      setLoading(false)
    }
  }, [coachClientId])

  useEffect(() => { void load() }, [load])

  if (!coachClientId) {
    return <p style={{ fontSize: TYPE.secondary, color: T.DIM, margin: 0 }}>No activity logged yet.</p>
  }
  if (loading) {
    return <p style={{ fontSize: TYPE.secondary, color: T.MUTED, margin: 0 }}>Loading history…</p>
  }
  if (loadError) {
    return (
      <div>
        <div style={{ fontSize: TYPE.secondary, color: T.ERROR, background: T.ERROR_BG, border: "1px solid rgba(255,120,120,0.30)", borderRadius: 10, padding: "10px 12px" }}>
          {loadError}
        </div>
        <button style={{ ...btnSecondary, marginTop: 12 }} onClick={() => void load()}>Retry</button>
      </div>
    )
  }
  if (events.length === 0) {
    return <p style={{ fontSize: TYPE.secondary, color: T.DIM, margin: 0 }}>No activity logged yet.</p>
  }

  const shown = expanded ? events : events.slice(0, HISTORY_PREVIEW)
  const hidden = events.length - HISTORY_PREVIEW

  return (
    <div style={{ display: "flex", flexDirection: "column" }}>
      {shown.map((e, i) => (
        <div
          key={`${e.created_at}-${i}`}
          style={{
            display: "flex", alignItems: "flex-start", gap: 10,
            padding: "9px 0",
            borderTop: i === 0 ? "none" : `1px solid ${T.BORDER_SOFT}`,
          }}
        >
          {/* Quiet timeline marker */}
          <span aria-hidden style={{ marginTop: 6, width: 6, height: 6, borderRadius: 999, background: T.DIM, flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: TYPE.secondary, color: T.TEXT }}>{describe(e)}</div>
            <div style={{ fontSize: TYPE.micro, color: T.DIM, marginTop: 2 }} title={`${exactTime(e.created_at)} · ${relTime(e.created_at)}`}>
              {stamp(e.created_at)} · {actorLabel(e)}
            </div>
          </div>
        </div>
      ))}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setExpanded((x) => !x)}
          aria-expanded={expanded}
          style={{ ...btnSecondary, alignSelf: "flex-start", marginTop: 10, minHeight: 0, padding: "6px 14px", fontSize: TYPE.micro }}
        >
          {expanded ? "Show fewer" : `Show ${hidden} more`}
        </button>
      )}
    </div>
  )
}
