"use client"

import React, { useEffect, useMemo, useState, useCallback } from "react"
import { SPACE, TYPE } from "../../../../../lib/theme/surfaces"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { getSupabaseBrowser } from "../../../../../lib/supabase-browser"
import {
  T,
  input,
  textarea,
  btnPrimary,
  btnSecondary,
  card,
  eyebrow,
  label,
  selectDarkInk,
  selectDarkOption,
} from "../../../../../lib/dashboard-theme"
import { leadSourceStyle } from "../../_prospects/leadSourceUi"
import { leadSourceLabel } from "../../../../../lib/prospects/model"
import ProfilePersonasTab, { type ClientProfileFull, type ClientPersonaFull } from "./ProfilePersonasTab"
import { NotesTab } from "./NotesTab"
import { AddNotePanel, type NoteSubmitInput } from "./AddNotePanel"
import { MessagePanel } from "../../_messaging/MessagePanel"
import { TaskList } from "../../_tasks/TaskList"
import { TaskFormModal } from "../../_tasks/TaskFormModal"

/** Tomorrow, as an ISO instant, with no time component that matters. */
function tomorrowIso(): string {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(12, 0, 0, 0)
  return d.toISOString()
}
import { ClientHeaderStrip } from "./dashboard/ClientHeaderStrip"
import { LanesPanel } from "../../../lanes/LanesPanel"
import type { LifecycleStatus } from "../../LifecycleStatusPill"
import { ApplicationStatusEditPill } from "./ApplicationStatusEditPill"
import { isHiddenStatus } from "../../../../_lib/applicationStatuses"
import { hiddenByLine, type HiddenInfo } from "../../../tracker/ApplicationCard"
import type { ApplicationStatus } from "../../../../_lib/applicationStatuses"
import { SavingSpinner } from "../../SavingSpinner"
import { NoteVisibilityIcon } from "../../NoteVisibilityIcon"
import { LoadingShell } from "../../LoadingShell"
import { InfoCard, type InfoGroup } from "../../InfoCard"
import { formatDate } from "../../formatDate"
import { DashboardView } from "./dashboard/DashboardView"
import { EngagementsTab } from "./EngagementsTab"
import { ClientTopicNotes } from "./ClientTopicNotes"
import { LibraryTab } from "./LibraryTab"
import { HistoryTab } from "./HistoryTab"
import { CommunicationsTab } from "./CommunicationsTab"
import { WorkbooksTab } from "./WorkbooksTab"
import { DeleteJob, JobDetailPanel, type PanelSection } from "./JobDetailPanel"
import { LinkCompanyControl } from "./LinkCompanyControl"
import { describeClientStatus } from "@/lib/coachRecommendations"
import { PracticeTab } from "./PracticeTab"

// 5-tab layout per Phase 2 Commit 2.4. The previous "history" (Analyses
// History) tab was removed entirely — its surface no longer ships in the
// Beta. jobfit_runs table + sourced_by_coach_id column intentionally
// retained (data is preserved; only the surface is gone).
// "engagements" added for the attached-package snapshots (Client Engagement UI).
// "history" added for the read-only event timeline (Client Event Log UI).
type Tab = "dashboard" | "tracker" | "source" | "lanes" | "notes" | "tasks" | "analysis" | "engagements" | "workbooks" | "practice" | "library" | "communications" | "history"

// Status filter buckets exposed to Job Tracker tab via URL ?status= param
// or in-app tile click. "all" = no filter.
type StatusFilter = "all" | "interviewing" | "offer" | "rejected"
const STATUS_FILTERS: StatusFilter[] = ["all", "interviewing", "offer", "rejected"]

// The Profile & Personas tab needs the full editable shape; other tabs
// only read .name / .email / .id / .is_default — all subsets of these.
type ClientProfile = ClientProfileFull
type ClientPersona = ClientPersonaFull

type CoachRec = {
  id: string
  company: string
  title: string
  priority: string | null
  coaching_note: string | null
  client_status: string | null
  apply_by: string | null
  verdict: string | null
  recommended_action: string | null
  created_at: string | null
  /** The client's tracker row this recommendation created (null on a few old rows). */
  application_id: string | null
}

type ClientApplication = {
  id: string
  company_name: string
  job_title: string
  application_status: string
  /** 'supporter' when the client accepted a job a supporter suggested. */
  added_by_role?: string
  added_by_name?: string | null
  signal_decision: string | null
  signal_score: number | null
  job_url: string | null
  job_description: string | null
  created_at: string | null
  has_jobfit?: boolean
  has_cover_letter?: boolean
  /** The networking-board company this job is linked to, or null. */
  linked_company?: { id: string; name: string } | null
  coach_annotations: any[]
  /** Closed / Not Interested: who set it (client or coach), when, what Restore puts back. */
  hidden?: HiddenInfo
}

const rowQuietBtn: React.CSSProperties = {
  background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit",
  fontSize: TYPE.micro, fontWeight: 800, color: T.INK_LINK, whiteSpace: "nowrap",
}

async function getToken() {
  const { data: { session } } = await getSupabaseBrowser().auth.getSession()
  if (session?.access_token) return session.access_token
  return sessionStorage.getItem("signal_handoff_token")
}

async function authFetch(url: string, opts: RequestInit = {}) {
  const token = await getToken()
  return fetch(url, {
    ...opts,
    headers: {
      ...(opts.headers || {}),
      Authorization: `Bearer ${token}`,
      ...(opts.body && typeof opts.body === "string" ? { "Content-Type": "application/json" } : {}),
    },
  })
}

const PRIORITY_STYLE: Record<string, { bg: string; color: string }> = {
  urgent: { bg: "rgba(248,113,113,0.15)", color: T.ERROR },
  high: { bg: "rgba(254,176,106,0.15)", color: T.INK_EMPHASIS },
  normal: { bg: "rgba(81,173,229,0.12)", color: T.INK_LINK },
}

const DECISION_STYLE: Record<string, { bg: string; color: string }> = {
  "Priority Apply": { bg: "rgba(15,214,104,0.15)", color: T.SUCCESS },
  Apply: { bg: "rgba(0,179,179,0.12)", color: T.SUCCESS },
  Review: { bg: "rgba(212,164,68,0.15)", color: T.INK_EMPHASIS },
  Pass: { bg: "rgba(232,112,112,0.12)", color: T.ERROR },
}

function Badge({ text, style: s }: { text: string; style: { bg: string; color: string } }) {
  return (
    <span style={{
      background: s.bg, color: s.color,
      fontSize: TYPE.label, fontWeight: 900, letterSpacing: 0.8, textTransform: "uppercase",
      padding: "3px 10px", borderRadius: 999, whiteSpace: "nowrap",
    }}>
      {text}
    </span>
  )
}

// ── Client Information card (arc 1, display-only) ──
// The profile GET `capture` namespace = the coach_clients prospect-capture
// columns, which persist through convert (Commit 1). Source/education label
// maps + timeAgo are duplicated inline per the established coach-route pattern
// (the same maps live on the prospect detail page).

type Capture = {
  source_category: string | null
  source_detail: string | null
  invited_email: string | null
  phone: string | null
  linkedin_url: string | null
  current_title: string | null
  current_company: string | null
  location: string | null
  years_experience_approx: number | null
  education_status: string | null
  university: string | null
  field_of_study: string | null
  grad_date: string | null
  target_roles: string | null
  target_locations: string | null
  preferred_locations: string | null
  timeline: string | null
  job_type: string | null
  tags: string | null
  invited_at: string | null
  last_activity_at: string | null
}

const EDUCATION_LABEL: Record<string, string> = {
  in_school: "In school", graduated: "Graduated", na: "Not applicable",
}

function timeAgo(iso: string | null): string {
  if (!iso) return ""
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 0) return "Just now"
  const d = Math.floor(ms / (24 * 60 * 60 * 1000))
  if (d === 0) return "Today"
  if (d === 1) return "Yesterday"
  if (d < 7) return `${d}d ago`
  if (d < 30) return `${Math.floor(d / 7)}w ago`
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
}

// Map the capture namespace → InfoCard groups. Lives here (page render), NOT in
// the dumb InfoCard. 6-field null-coalesce — target_roles, target_locations,
// preferred_locations, timeline, job_type, invited_email prefer capture and
// fall back to client_profiles; every other field reads capture directly.
// Each row's `show` is presence-based, so a group whose rows are all null
// collapses entirely (InfoCard's empty-group filter): a capture-NULL client
// shows TARGETING (via fallback) + EMAIL, but no blank CONTACT/EDUCATION.
function buildClientInfoGroups(cap: Capture | null, profile: ClientProfile): InfoGroup[] {
  const c: Partial<Capture> = cap ?? {}
  const email = c.invited_email ?? profile.email ?? null
  const roles = c.target_roles ?? (profile as any).target_roles ?? null
  const locations = c.target_locations ?? (profile as any).target_locations ?? null
  const preferred = c.preferred_locations ?? (profile as any).preferred_locations ?? null
  const timeline = c.timeline ?? (profile as any).timeline ?? null
  const jobType = c.job_type ?? (profile as any).job_type ?? null
  // phone, linkedin, and the education fields are captured on client_profiles
  // by the direct Create Client flow, so fall back to the profile when the
  // coach_clients capture column is null (same pattern as targeting above).
  const phone = c.phone ?? (profile as any).phone ?? null
  const linkedin = c.linkedin_url ?? (profile as any).linkedin_url ?? null
  const educationStatus = c.education_status ?? (profile as any).education_status ?? null
  const university = c.university ?? (profile as any).university ?? null
  const gradDate = c.grad_date ?? (profile as any).grad_date ?? null

  const sourceStyle = leadSourceStyle(c.source_category)
  const sourceBadge = c.source_category ? (
    <span style={{ display: "inline-block", background: sourceStyle.bg, color: sourceStyle.color, fontSize: TYPE.micro, fontWeight: 900, letterSpacing: 0.8, textTransform: "uppercase", padding: "3px 10px", borderRadius: 999 }}>
      {leadSourceLabel(c.source_category)}
    </span>
  ) : null
  const phoneVal = phone ? (
    <a href={`tel:${phone}`} style={{ color: T.TEXT, textDecoration: "none" }}>{phone}</a>
  ) : null
  const linkedinVal = linkedin ? (
    <a href={linkedin} target="_blank" rel="noopener noreferrer" style={{ color: T.INK_LINK, textDecoration: "none" }}>{linkedin}</a>
  ) : null

  return [
    { title: "CONTACT", rows: [
      { label: "SOURCE", value: sourceBadge, show: !!c.source_category },
      { label: "DETAIL", value: c.source_detail, show: !!c.source_detail },
      { label: "EMAIL", value: email, show: !!email },
      { label: "PHONE", value: phoneVal, show: !!phone },
      { label: "LINKEDIN", value: linkedinVal, show: !!linkedin },
    ] },
    { title: "CURRENT ROLE", rows: [
      { label: "TITLE", value: c.current_title, show: !!c.current_title },
      { label: "COMPANY", value: c.current_company, show: !!c.current_company },
      { label: "LOCATION", value: c.location, show: !!c.location },
      { label: "EXPERIENCE", value: c.years_experience_approx != null ? `${c.years_experience_approx} yrs` : null, show: c.years_experience_approx != null },
    ] },
    { title: "EDUCATION", rows: [
      { label: "STATUS", value: educationStatus ? (EDUCATION_LABEL[educationStatus] ?? educationStatus) : null, show: !!educationStatus },
      { label: "UNIVERSITY", value: university, show: !!university },
      { label: "FIELD", value: c.field_of_study, show: !!c.field_of_study },
      { label: "GRAD DATE", value: gradDate ? formatDate(gradDate) : null, show: !!gradDate },
    ] },
    { title: "TARGETING", rows: [
      // Capped at two lines. A client targeting ten role titles turned the
      // header into four lines of prose before the tabs, and the header is
      // meant to be glanceable.
      { label: "ROLES", value: roles, show: !!roles, clamp: 2 },
      { label: "LOCATIONS", value: locations, show: !!locations },
      { label: "PREFERRED", value: preferred, show: !!preferred },
      { label: "TIMELINE", value: timeline, show: !!timeline },
      { label: "JOB TYPE", value: jobType, show: !!jobType },
    ] },
    { title: "OTHER", rows: [
      { label: "TAGS", value: c.tags, show: !!c.tags },
      { label: "ADDED", value: c.invited_at ? formatDate(c.invited_at) : null, show: !!c.invited_at },
      { label: "ACTIVITY", value: c.last_activity_at ? timeAgo(c.last_activity_at) : null, show: !!c.last_activity_at },
    ] },
  ]
}

export default function CoachClientPage() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const clientId = params.clientId as string

  // Default tab is dashboard. Initial URL param respected if present so
  // deep-links into a tab still work; navigating away and back resets to
  // dashboard because the URL has no ?tab on entry from My Clients.
  const initialTab = (searchParams.get("tab") as Tab) || "dashboard"
  const [tab, setTab] = useState<Tab>(initialTab)

  // Job Tracker status filter. Set by metrics-tile click on dashboard or
  // by ?status= URL param on entry.
  // Prefill carried by Score from a lane result. The job description is
  // deliberately NOT among these — the board has no job description to give, so
  // the coach pastes it. Read once on mount, as initialTab is.
  const [initialSource] = useState(() => ({
    title: searchParams.get("sc_title") || "",
    company: searchParams.get("sc_company") || "",
    url: searchParams.get("sc_url") || "",
    laneResult: searchParams.get("lane_result") || null,
    // From the Job Queue: every copy of the job this client has. Sending the
    // job marks them all Fit (recommend-job, posting_match_ids).
    matchIds: (searchParams.get("match") || "").split(",").map((s) => s.trim()).filter(Boolean),
    // From JobFit Flags ("Send to client"): the flag's id. Its job description,
    // persona and posting are loaded from the flag on mount.
    flag: searchParams.get("flag") || null,
    // From Intel Jobs ("Add to client"): the row's saves. The newest saved job
    // description among them fills an empty description box.
    intelSaves: searchParams.get("intel_saves") || "",
  }))

  const initialStatus = searchParams.get("status") as StatusFilter | null
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(
    initialStatus && STATUS_FILTERS.includes(initialStatus) ? initialStatus : "all"
  )

  const [clientProfile, setClientProfile] = useState<ClientProfile | null>(null)
  const [clientPersonas, setClientPersonas] = useState<ClientPersona[]>([])
  // coach_clients.id for (this client_profile_id, authed coach) — the engagement
  // API is keyed by it. Resolved once from the profile route on load.
  const [coachClientId, setCoachClientId] = useState<string | null>(null)
  const [acceptedAt, setAcceptedAt] = useState<string | null>(null)
  const [lifecycleStatus, setLifecycleStatus] = useState<LifecycleStatus>("Active")
  const [nightlySearch, setNightlySearch] = useState(false)
  // Prospect-capture columns from the profile GET `capture` namespace (Commit 1),
  // rendered as the read-only "Client Information" card (arc 1).
  const [capture, setCapture] = useState<Capture | null>(null)
  // invited_at is the single source of truth for the invite badge + button.
  // create-client defers the invite email; the coach sends it from here. Seeded
  // from the profile GET `capture` namespace and updated in place on a
  // successful send so badge + button flip (Send→Re-send, "not yet
  // invited"→"Invited {date}") without a page reload.
  const [invitedAt, setInvitedAt] = useState<string | null>(null)
  const [sendingInvite, setSendingInvite] = useState(false)
  const [inviteError, setInviteError] = useState<string | null>(null)
  const [coachRecs, setCoachRecs] = useState<CoachRec[]>([])
  const [clientApps, setClientApps] = useState<ClientApplication[]>([])
  // Jobs the client's supporters suggested, waiting or decided. Read only here:
  // only the client accepts or passes.
  const [supporterSuggestions, setSupporterSuggestions] = useState<Array<{
    id: string; company_name: string; job_title: string; status: "pending" | "accepted" | "dismissed"
    added_by_name: string | null; created_at: string
  }>>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  // Source tab state
  const [sourceUrl, setSourceUrl] = useState("")
  const [fetchingUrl, setFetchingUrl] = useState(false)
  const [sourceCompany, setSourceCompany] = useState("")
  const [sourceTitle, setSourceTitle] = useState("")
  const [sourceJD, setSourceJD] = useState("")
  // Set when the job on the Source form arrived from a lane result, so a
  // successful send can mark that row. Null for a hand-pasted job.
  const [laneResultId, setLaneResultId] = useState<string | null>(null)
  const [jobQueueMatchIds, setJobQueueMatchIds] = useState<string[]>([])
  // Set when the job on the form came from a JobFit flag; a successful send
  // marks that flag sent.
  const [fromFlagId, setFromFlagId] = useState<string | null>(null)
  // "Flag this result": saves the run for Peri, nothing reaches the client.
  const [showFlagBox, setShowFlagBox] = useState(false)
  const [flagNote, setFlagNote] = useState("")
  const [flagging, setFlagging] = useState(false)
  const [flagSaved, setFlagSaved] = useState<number | false>(false)
  const [selectedPersona, setSelectedPersona] = useState("")
  const [running, setRunning] = useState(false)
  const [runResult, setRunResult] = useState<any>(null)
  // Per-job detail side panel, opened from a Job Tracker row's links.
  const [jobPanelOpen, setJobPanelOpen] = useState(false)
  const [jobPanelAppId, setJobPanelAppId] = useState<string | null>(null)
  const [jobPanelSection, setJobPanelSection] = useState<PanelSection>("jobfit")

  // Annotation state (sent with run)
  const [annPriority, setAnnPriority] = useState("this_week")
  const [annAction, setAnnAction] = useState("apply")
  const [annNote, setAnnNote] = useState("")
  const [annApplyBy, setAnnApplyBy] = useState("")
  const [runError, setRunError] = useState("")
  const [runSuccess, setRunSuccess] = useState(false)
  const [showAnnotation, setShowAnnotation] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendSuccess, setSendSuccess] = useState(false)
  const [deletingNoteId, setDeletingNoteId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [recsExpanded, setRecsExpanded] = useState(false)
  const [editingRecId, setEditingRecId] = useState<string | null>(null)
  const [editRecNote, setEditRecNote] = useState("")
  const [editRecPriority, setEditRecPriority] = useState("")
  const [editRecAction, setEditRecAction] = useState("")
  const [editRecApplyBy, setEditRecApplyBy] = useState("")
  const [savingRec, setSavingRec] = useState(false)

  // Application card expand state (tracker tab)
  const [openAppIds, setOpenAppIds] = useState<Set<string>>(new Set())
  const [jdOpenIds, setJdOpenIds] = useState<Set<string>>(new Set())
  const [annotatingAppId, setAnnotatingAppId] = useState<string | null>(null)
  const [annotationNote, setAnnotationNote] = useState("")
  const [annotationPriority, setAnnotationPriority] = useState("info")
  const [annotationVisible, setAnnotationVisible] = useState(true)
  const [annotationSaving, setAnnotationSaving] = useState(false)

  // LinkedIn helper state (source tab)
  const [showLinkedInHelper, setShowLinkedInHelper] = useState(false)
  const [linkedInPasteText, setLinkedInPasteText] = useState("")
  // Blocked-site popup (mirrors the D2C JobFit flow): explains the
  // cut/paste workaround and offers to open the posting in a new window
  // (on the button click — a user gesture — so popup blockers allow it).
  const [showBlockedPopup, setShowBlockedPopup] = useState(false)

  // Notes tab + Add Note slide-in panel state.
  // notesRefreshKey gets bumped after the slide-in saves a note so the
  // Notes tab refetches even when the panel was opened from a different tab.
  // needsAttentionRefreshKey similarly drives the dashboard's
  // Needs-Attention section.
  const [addNoteOpen, setAddNoteOpen] = useState(false)
  const [messageOpen, setMessageOpen] = useState(false)
  const [emailsKey, setEmailsKey] = useState(0)

  // Add Task, from the header. Separate state from the Tasks tab so the modal
  // opens over whichever tab the coach happens to be on, the same way Add Note
  // already does.
  const [addTaskOpen, setAddTaskOpen] = useState(false)
  const [taskAssignees, setTaskAssignees] = useState<Array<{ id: string; name: string; email: string | null; active: boolean }>>([])
  const [meProfileId, setMeProfileId] = useState<string | null>(null)
  // Bumped after a save so the Tasks tab re-reads rather than showing a list
  // that predates the task just added.
  const [tasksRefresh, setTasksRefresh] = useState(0)
  const [notesRefreshKey, setNotesRefreshKey] = useState(0)
  const [needsAttentionRefreshKey, setNeedsAttentionRefreshKey] = useState(0)
  const [removingClient, setRemovingClient] = useState(false)

  // silent: true skips the setLoading(true) flip so a post-save refetch
  // doesn't unmount the page tree and flash the LoadingShell. Used by
  // Send-to-Dashboard and the per-app annotate flow — both already
  // have their own button-level saving state, so the brief stale
  // window (a few hundred ms) is preferable to a full-page flash.
  // Genuine initial-mount loads (useEffect → loadAll()) still flip
  // setLoading and render LoadingShell.
  const loadAll = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = opts?.silent === true
    if (!silent) setLoading(true)
    try {
      const [trackerRes, profileRes] = await Promise.all([
        authFetch(`/api/coach/clients/${clientId}/tracker`),
        authFetch(`/api/coach/clients/${clientId}/profile`),
      ])

      if (!trackerRes.ok || !profileRes.ok) {
        setError("Failed to load client data")
        if (!silent) setLoading(false)
        return
      }

      const trackerData = await trackerRes.json()
      const profileData = await profileRes.json()

      setClientProfile(profileData.profile || null)
      setClientPersonas(profileData.personas || [])
      setCoachClientId(profileData.coach_client_id ?? null)
      setAcceptedAt(profileData.accepted_at ?? null)
      setLifecycleStatus((profileData.lifecycle_status as LifecycleStatus) ?? "Active")
      setCapture((profileData.capture as Capture | null) ?? null)
      setNightlySearch(profileData.nightly_search === true)
      setInvitedAt((profileData.capture as Capture | null)?.invited_at ?? null)
      setClientApps(trackerData.applications || [])
      // The tracker returns raw coach_job_recommendations rows, whose columns are
      // company_name / job_title / signal_decision / apply_by_date. The cards read
      // company / title / verdict / apply_by, so without this they showed only the
      // note: no company, title, verdict or apply-by date.
      setCoachRecs(
        (trackerData.recommendations || []).map((r: Partial<CoachRec> & {
          id: string
          company_name?: string | null
          job_title?: string | null
          signal_decision?: string | null
          apply_by_date?: string | null
        }) => ({
          ...r,
          company: r.company ?? r.company_name ?? "",
          title: r.title ?? r.job_title ?? "",
          verdict: r.verdict ?? r.signal_decision ?? null,
          apply_by: r.apply_by ?? r.apply_by_date ?? null,
        })),
      )
      setSupporterSuggestions(trackerData.supporter_suggestions || [])

      // Default to first ACTIVE persona for the Source-a-Job selector.
      // Archived personas should never be auto-selected for new analyses.
      const personas = profileData.personas || []
      const activePersonas = personas.filter((p: ClientPersona) => !p.archived_at)
      if (activePersonas.length > 0) {
        const def = activePersonas.find((p: ClientPersona) => p.is_default) || activePersonas[0]
        setSelectedPersona((cur) => cur || def.id)
      }
    } catch {
      setError("Failed to load client data")
    }
    if (!silent) setLoading(false)
  }, [clientId])

  useEffect(() => { loadAll() }, [loadAll])

  // The assignee options and who "me" is, for the header's Add Task.
  // Fetched once per client page rather than when the modal opens, so the
  // select is already populated the moment it appears. A failure leaves the
  // dropdown empty and the modal still usable: Add Task is not worth an error
  // banner on a page that is mostly about something else.
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        // Only coaches who can open this client: anyone else is refused on save.
        const res = await authFetch(`/api/coach/tasks/assignees?client_profile_id=${encodeURIComponent(clientId)}`)
        const j = await res.json().catch(() => null)
        if (!alive || !res.ok || !j?.ok) return
        setTaskAssignees(j.assignees ?? [])
        setMeProfileId(j.me ?? null)
      } catch { /* dropdown stays empty */ }
    })()
    return () => { alive = false }
  }, [clientId])

  // Deep-link landing behavior for arrivals from
  // /dashboard/coach/applications-recent. Two URL hints drive two
  // effects on the tracker tab once data is loaded:
  //   - ?expand=app-<id>  → auto-open that card via the existing
  //                          openAppIds Set (same mechanism as the
  //                          header-click toggle, so the rendered
  //                          expanded state is identical)
  //   - #app-<id>          → scroll the card into view centered
  // Browser-native anchor scroll races with React tab-switch + fetch,
  // so we both auto-expand and re-scroll explicitly once
  //   (a) the tracker tab is active, and
  //   (b) loading flipped false → app rows are now in the DOM with
  //       id="app-<id>" anchors.
  useEffect(() => {
    if (loading || tab !== "tracker") return
    if (typeof window === "undefined") return
    const params = new URLSearchParams(window.location.search)
    const expand = params.get("expand")
    if (expand && expand.startsWith("app-")) {
      const appId = expand.slice(4)
      setOpenAppIds((prev) => {
        if (prev.has(appId)) return prev
        const next = new Set(prev)
        next.add(appId)
        return next
      })
    }
    const hash = window.location.hash
    if (!hash || !hash.startsWith("#app-")) return
    requestAnimationFrame(() => {
      const el = document.getElementById(hash.slice(1))
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" })
    })
  }, [loading, tab])

  async function fetchUrl() {
    if (!sourceUrl.trim()) return
    setFetchingUrl(true)
    setShowLinkedInHelper(false)
    setShowBlockedPopup(false)
    setRunError('')
    try {
      const res = await authFetch("/api/parse-job-url", {
        method: "POST",
        body: JSON.stringify({ url: sourceUrl.trim() }),
      })
      const j = await res.json()
      // Any site we can't read (LinkedIn, Indeed, a bot wall, a page with no
      // readable description) gets the same open-and-paste popup. parse-job-url
      // marks every such failure with suggestion "paste_text".
      if (res.ok) {
        if (j.jobDescription) setSourceJD(j.jobDescription)
        if (j.companyName) setSourceCompany(j.companyName)
        if (j.jobTitle) setSourceTitle(j.jobTitle)
        if (!j.jobDescription) {
          setShowBlockedPopup(true)
          setShowLinkedInHelper(true)
          setLinkedInPasteText("")
        }
      } else if (j.suggestion === "paste_text") {
        setShowBlockedPopup(true)
        setShowLinkedInHelper(true)
        setLinkedInPasteText("")
      } else {
        setRunError(j.error || "Failed to fetch job details from this URL. Try pasting the description manually.")
      }
    } catch {
      setRunError("Network error fetching URL. Please try again or paste the job description manually.")
    } finally {
      setFetchingUrl(false)
    }
  }

  async function parseLinkedInPaste() {
    if (!linkedInPasteText.trim()) return
    if (linkedInPasteText.trim().length < 50) {
      setRunError("Please paste more content. Select the full job page, not just the title.")
      return
    }
    setFetchingUrl(true)
    setRunError('')
    try {
      const res = await authFetch("/api/parse-job-text", {
        method: "POST",
        body: JSON.stringify({ text: linkedInPasteText.trim() }),
      })
      const j = await res.json()
      if (!res.ok) {
        setRunError(j.error || "Failed to parse the pasted text. Try pasting more content or enter the job details manually.")
        return
      }
      const hasDescription = j.jobDescription && j.jobDescription.length > 20
      const hasTitle = j.jobTitle && j.jobTitle.length > 1
      const hasCompany = j.companyName && j.companyName.length > 1
      if (!hasDescription && !hasTitle && !hasCompany) {
        setRunError("Could not extract job details from the pasted text. Try copying the entire page, or enter the company, title, and description manually below.")
        return
      }
      if (j.jobDescription) setSourceJD(j.jobDescription)
      if (j.companyName) setSourceCompany(j.companyName)
      if (j.jobTitle) setSourceTitle(j.jobTitle)
      setShowLinkedInHelper(false)
      setLinkedInPasteText("")
      if (!hasDescription) {
        setRunError("Extracted company and title but the job description was too short. Paste the full description in the Job Description field below.")
      }
    } catch {
      setRunError("Network error. Please try again or enter the job details manually.")
    } finally {
      setFetchingUrl(false)
    }
  }

  // Apply the Score prefill on first mount only. Not a dependency-driven effect:
  // re-running it would overwrite whatever the coach has since typed.
  useEffect(() => {
    if (initialSource.flag) {
      authFetch(`/api/coach/jobfit-flags/${encodeURIComponent(initialSource.flag)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          const f = j?.flag
          if (!f) return
          setSourceTitle(f.job_title || "")
          setSourceCompany(f.company_name || "")
          setSourceUrl(f.job_url || "")
          setSourceJD(f.job_description || "")
          if (f.persona_id) setSelectedPersona(f.persona_id)
          setFromFlagId(f.id)
        })
        .catch(() => {})
      return
    }
    if (!initialSource.title && !initialSource.company && !initialSource.url) return
    setSourceTitle(initialSource.title)
    setSourceCompany(initialSource.company)
    setSourceUrl(initialSource.url)
    setLaneResultId(initialSource.laneResult)
    setJobQueueMatchIds(initialSource.matchIds)
    // The Job Queue holds the posting's own description: fill it so the coach
    // does not have to paste. Only into an empty box.
    if (initialSource.matchIds[0]) {
      authFetch(`/api/coach/job-queue/posting?match_id=${encodeURIComponent(initialSource.matchIds[0])}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { if (j?.description) setSourceJD((cur) => cur || j.description) })
        .catch(() => {})
    }
    if (initialSource.intelSaves) {
      authFetch(`/api/coach/intel/jobs/description?saves=${encodeURIComponent(initialSource.intelSaves)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { if (j?.description) setSourceJD((cur) => cur || j.description) })
        .catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function clearSourceForm() {
    setSourceUrl(''); setSourceCompany(''); setSourceTitle(''); setSourceJD('')
    setLaneResultId(null)
    setJobQueueMatchIds([])
    setFromFlagId(null)
    setShowFlagBox(false); setFlagNote(''); setFlagSaved(false)
    {
      const active = clientPersonas.filter(p => !p.archived_at)
      setSelectedPersona(active.find(p => p.is_default)?.id || active[0]?.id || '')
    }
    setRunResult(null); setShowAnnotation(false); setSendSuccess(false)
    setAnnPriority('this_week'); setAnnAction('apply'); setAnnNote(''); setAnnApplyBy('')
    setRunError('')
  }

  // Set when the server could not separate the posting from a pasted page.
  // Holds the text it WOULD score, so the coach can read it before deciding.
  const [needsConfirm, setNeedsConfirm] = useState<{ text: string; reason: string } | null>(null)

  async function runDryAnalysis(confirmedText?: string) {
    if (!sourceJD.trim() || !selectedPersona) return
    setRunning(true); setRunResult(null); setRunError(''); setSendSuccess(false); setShowAnnotation(false)
    setShowFlagBox(false); setFlagNote(''); setFlagSaved(false)
    if (!confirmedText) setNeedsConfirm(null)
    try {
      const res = await authFetch("/api/coach/recommend-job", {
        method: "POST",
        body: JSON.stringify({
          client_profile_id: clientId,
          persona_id: selectedPersona,
          company_name: sourceCompany,
          job_title: sourceTitle,
          job_description: sourceJD,
          job_url: sourceUrl || null,
          dry_run: true,
          ...(confirmedText ? { confirmed_job_text: confirmedText } : {}),
        }),
      })
      const j = await res.json()
      // NOT SCORED YET. The paste looked like a web page and the posting could
      // not be bounded inside it, so the server stopped and sent back what it
      // WOULD score. Guessing here is how a confident wrong answer gets made.
      if (res.ok && j.needs_confirmation) {
        setNeedsConfirm({ text: j.isolation?.text ?? sourceJD, reason: j.isolation?.reason ?? "" })
        setRunning(false)
        return
      }
      if (res.ok) {
        setNeedsConfirm(null)
        setRunResult(j.jobfit || j)
        const decision = j.jobfit?.decision || j.decision || ''
        if (decision === 'Priority Apply') { setAnnPriority('urgent'); setAnnAction('apply'); setAnnNote('Strong fit. Apply immediately. This aligns well with your background.') }
        else if (decision === 'Apply') { setAnnPriority('this_week'); setAnnAction('apply'); setAnnNote('Good opportunity worth pursuing this week.') }
        else if (decision === 'Review') { setAnnPriority('when_ready'); setAnnAction('research_first'); setAnnNote('Proceed carefully. Review the requirements against your background before applying.') }
        else { setAnnPriority('not_recommended'); setAnnAction('skip'); setAnnNote('Low fit based on your current profile. Flagging for your awareness.') }
      } else {
        setRunError(j.error || "Analysis failed.")
      }
    } catch { setRunError("Network error.") }
    setRunning(false)
  }

  async function flagResult() {
    if (!runResult) return
    setFlagging(true); setRunError('')
    try {
      const res = await authFetch("/api/coach/jobfit-flags", {
        method: "POST",
        body: JSON.stringify({
          client_profile_id: clientId,
          persona_id: selectedPersona || null,
          company_name: sourceCompany,
          job_title: sourceTitle,
          job_description: sourceJD,
          job_url: sourceUrl || null,
          result_json: runResult,
          note: flagNote,
        }),
      })
      if (res.ok) { const j = await res.json().catch(() => ({})); setFlagSaved(j.flag_number ?? 0); setShowFlagBox(false) }
      else {
        const j = await res.json().catch(() => ({}))
        setRunError(j.error || "Could not save the flag.")
      }
    } catch { setRunError("Network error.") }
    setFlagging(false)
  }

  async function sendToClientDashboard() {
    if (annNote.trim().length < 20) return
    setSending(true)
    try {
      const res = await authFetch("/api/coach/recommend-job", {
        method: "POST",
        body: JSON.stringify({
          client_profile_id: clientId,
          persona_id: selectedPersona,
          company_name: sourceCompany,
          job_title: sourceTitle,
          job_description: sourceJD,
          job_url: sourceUrl || null,
          dry_run: false,
          cached_analysis: runResult,
          priority: annPriority,
          coaching_note: annNote,
          recommended_action: annAction,
          apply_by_date: annApplyBy || null,
          ...(jobQueueMatchIds.length ? { posting_match_ids: jobQueueMatchIds } : {}),
        }),
      })
      if (res.ok) {
        setSendSuccess(true)
        setRunSuccess(true)
        // The row leaves the lane queue only now, because sending is the
        // decision. A failure here is not surfaced as a send failure: the
        // recommendation did reach the client, and telling the coach otherwise
        // would invite them to send it twice.
        if (laneResultId) {
          await authFetch("/api/lanes/results", {
            method: "PATCH",
            body: JSON.stringify({ id: laneResultId, action: "push" }),
          }).catch(() => {})
          setLaneResultId(null)
        }
        if (fromFlagId) {
          await authFetch(`/api/coach/jobfit-flags/${encodeURIComponent(fromFlagId)}`, {
            method: "PATCH",
            body: JSON.stringify({ sent: true }),
          }).catch(() => {})
          setFromFlagId(null)
        }
        await loadAll({ silent: true })
        setTimeout(() => clearSourceForm(), 3000)
      } else {
        const j = await res.json()
        setRunError(j.error || "Failed to send.")
      }
    } catch { setRunError("Network error.") }
    setSending(false)
  }

  // A tracker job's expanded detail: panel links, company link, posting URL,
  // job description, coach notes, add-note form and Delete. Their Applications
  // rows and From You cards both open this, so a sourced job shows the same
  // details wherever it sits.
  function renderAppDetails(app: ClientApplication) {
    const isAnnotating = annotatingAppId === app.id
    return (
                        <div style={{ marginTop: 14, borderTop: `1px solid ${T.BORDER_SOFT}`, paddingTop: 14 }}>
                          {/* Per-job detail links — open the side panel focused on the
                              clicked section. With a JobFit run, Positioning and Cover
                              Letter always show: the panel is where a coach runs them.
                              Without one, Cover Letter shows only when one was run. */}
                          {(app.has_jobfit || app.has_cover_letter) && (
                            <div style={{ display: "flex", gap: 16, marginBottom: 12 }}>
                              {app.has_jobfit && (
                                <button
                                  onClick={() => { setJobPanelAppId(app.id); setJobPanelSection("jobfit"); setJobPanelOpen(true) }}
                                  style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: TYPE.secondary, fontWeight: 700, color: T.INK_LINK, textDecoration: "underline" }}
                                >
                                  Full Jobfit
                                </button>
                              )}
                              {app.has_jobfit && (
                                <button
                                  onClick={() => { setJobPanelAppId(app.id); setJobPanelSection("positioning"); setJobPanelOpen(true) }}
                                  style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: TYPE.secondary, fontWeight: 700, color: T.WRN_TEAL, textDecoration: "underline" }}
                                >
                                  Positioning
                                </button>
                              )}
                              {(app.has_jobfit || app.has_cover_letter) && (
                                <button
                                  onClick={() => { setJobPanelAppId(app.id); setJobPanelSection("coverletter"); setJobPanelOpen(true) }}
                                  style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontSize: TYPE.secondary, fontWeight: 700, color: T.INK_EMPHASIS, textDecoration: "underline" }}
                                >
                                  Cover Letter
                                </button>
                              )}
                            </div>
                          )}
                          <div style={{ marginBottom: 12 }}>
                            <LinkCompanyControl
                              clientProfileId={clientId}
                              applicationId={app.id}
                              jobCompanyName={app.company_name ?? null}
                              linked={app.linked_company ?? null}
                              authFetch={authFetch}
                              onChanged={() => void loadAll({ silent: true })}
                            />
                          </div>
                          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
                            <div style={{ fontSize: TYPE.secondary, color: T.DIM }}>
                              <span style={{ color: T.MUTED, fontWeight: 700 }}>URL: </span>
                              {app.job_url
                                ? <a href={app.job_url} target="_blank" rel="noopener noreferrer" style={{ color: T.INK_LINK, textDecoration: "underline" }}>{app.job_url}</a>
                                : <span style={{ color: T.DIM }}>No URL saved</span>
                              }
                            </div>
                            {app.created_at && (
                              <div style={{ fontSize: TYPE.secondary, color: T.DIM }}>
                                <span style={{ color: T.MUTED, fontWeight: 700 }}>Date: </span>
                                {new Date(app.created_at).toLocaleDateString()}
                              </div>
                            )}
                          </div>

                          {/* Job Description — read-only, saved from the
                              scoring run so the client can reread it for
                              interview prep after the posting comes down.
                              Mirrors the client tracker section. Null for
                              manual/legacy jobs → nothing renders. */}
                          {app.job_description && (
                            <div style={{ marginBottom: 12, background: T.GLASS, borderRadius: 10, padding: "12px 14px", border: `1px solid ${T.BORDER_SOFT}` }}>
                              <div onClick={() => setJdOpenIds((prev) => { const next = new Set(prev); next.has(app.id) ? next.delete(app.id) : next.add(app.id); return next })} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}>
                                <span style={{ ...eyebrow, fontSize: TYPE.micro, color: T.DIM }}>JOB DESCRIPTION</span>
                                <span style={{ fontSize: TYPE.secondary, color: T.DIM }}>{jdOpenIds.has(app.id) ? "▲" : "▼"}</span>
                              </div>
                              <p style={{ fontSize: TYPE.micro, color: T.DIM, margin: "4px 0 0" }}>
                                Saved from when this job was scored, so you can reread it even if the original posting comes down.
                              </p>
                              {jdOpenIds.has(app.id) && (
                                <div style={{ marginTop: 10, fontSize: TYPE.secondary, color: T.MUTED, lineHeight: "18px", whiteSpace: "pre-wrap", wordBreak: "break-word", maxHeight: 360, overflowY: "auto" }}>
                                  {app.job_description}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Existing annotations */}
                          {app.coach_annotations?.length > 0 && (
                            <div style={{ marginBottom: 12 }}>
                              <div style={{ ...eyebrow, fontSize: TYPE.micro, color: T.DIM, marginBottom: 6 }}>YOUR NOTES</div>
                              {app.coach_annotations.map((ann: any, i: number) => (
                                <p key={i} style={{ fontSize: TYPE.secondary, color: T.MUTED, lineHeight: "18px", marginBottom: 4, paddingLeft: 8, borderLeft: `2px solid ${T.WRN_ORANGE}40`, display: "flex", alignItems: "flex-start", gap: 6 }}>
                                  <span style={{ marginTop: 3 }}>
                                    <NoteVisibilityIcon visible={ann.visible_to_client !== false} />
                                  </span>
                                  <span>{ann.note}</span>
                                </p>
                              ))}
                            </div>
                          )}

                          {/* Add coaching note button / inline form */}
                          {!isAnnotating ? (
                            <button
                              onClick={() => {
                                setAnnotatingAppId(app.id)
                                setAnnotationNote("")
                                setAnnotationPriority("info")
                                setAnnotationVisible(true)
                              }}
                              style={{ ...btnSecondary, fontSize: TYPE.micro, padding: "6px 14px", borderRadius: 8, color: T.INK_EMPHASIS, borderColor: "rgba(254,176,106,0.3)" }}
                            >
                              + Add coaching note
                            </button>
                          ) : (
                            <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 4 }}>
                              {/* Form-fields wrapper: dim during save (Phase 4.1.5). Sibling
                                  of the button row below so the buttons stay full-visibility
                                  with their own disabled/spinner state. */}
                              <div
                                style={{
                                  display: "flex",
                                  flexDirection: "column",
                                  gap: 10,
                                  opacity: annotationSaving ? 0.5 : 1,
                                  pointerEvents: annotationSaving ? "none" : "auto",
                                  transition: "opacity 120ms ease",
                                }}
                              >
                              <div>
                                <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 5, fontSize: TYPE.micro }}>PRIORITY</span>
                                <div style={{ display: "flex", gap: 6 }}>
                                  {(["urgent", "important", "info", "positive"] as const).map((p) => (
                                    <button
                                      key={p}
                                      onClick={() => setAnnotationPriority(p)}
                                      style={{
                                        fontSize: TYPE.label, fontWeight: 900, padding: "4px 10px", borderRadius: 6, cursor: "pointer",
                                        textTransform: "uppercase", letterSpacing: 0.6,
                                        border: annotationPriority === p ? `1px solid ${T.WRN_ORANGE}50` : `1px solid ${T.BORDER_SOFT}`,
                                        background: annotationPriority === p ? "rgba(254,176,106,0.1)" : T.GLASS,
                                        color: annotationPriority === p ? T.INK_EMPHASIS : T.DIM,
                                      }}
                                    >
                                      {p}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <textarea
                                style={{ ...textarea, minHeight: 60, fontSize: TYPE.secondary }}
                                placeholder="Coaching note..."
                                value={annotationNote}
                                onChange={(e) => setAnnotationNote(e.target.value)}
                              />
                              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: TYPE.secondary, color: T.MUTED, cursor: "pointer" }}>
                                <input
                                  type="checkbox"
                                  checked={annotationVisible}
                                  onChange={(e) => setAnnotationVisible(e.target.checked)}
                                  style={{ accentColor: T.WRN_ORANGE }}
                                />
                                Visible to client
                              </label>
                              </div>
                              <div style={{ display: "flex", gap: 8 }}>
                                <button
                                  onClick={async () => {
                                    if (!annotationNote.trim()) return
                                    setAnnotationSaving(true)
                                    try {
                                      const res = await authFetch("/api/coach/annotate", {
                                        method: "POST",
                                        body: JSON.stringify({
                                          client_profile_id: clientId,
                                          target_type: "application",
                                          target_id: app.id,
                                          application_id: app.id,
                                          note: annotationNote,
                                          priority: annotationPriority,
                                          visible_to_client: annotationVisible,
                                        }),
                                      })
                                      if (res.ok) {
                                        setAnnotatingAppId(null)
                                        setAnnotationNote("")
                                        await loadAll({ silent: true })
                                      }
                                    } finally {
                                      setAnnotationSaving(false)
                                    }
                                  }}
                                  disabled={annotationSaving || !annotationNote.trim()}
                                  style={{ ...btnPrimary, fontSize: TYPE.micro, padding: "6px 14px", background: "#FEB06A", color: "var(--sig-ink-on-bright, #04060F)", opacity: annotationSaving || !annotationNote.trim() ? 0.5 : 1, display: "inline-flex", alignItems: "center", gap: 6 }}
                                >
                                  {annotationSaving && <SavingSpinner size={10} />}
                                  {annotationSaving ? "Saving..." : "Save Note"}
                                </button>
                                <button
                                  onClick={() => setAnnotatingAppId(null)}
                                  disabled={annotationSaving}
                                  style={{ ...btnSecondary, fontSize: TYPE.micro, padding: "6px 12px", opacity: annotationSaving ? 0.5 : 1 }}
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                          {/* A job a coach added (Job Queue Add Job, Source a Job)
                              can be deleted from the row itself; the DELETE
                              route checks team and full access. */}
                          {(app.added_by_role === "coach" || recAppIds.has(app.id)) && (
                            <DeleteJob
                              onDelete={async () => {
                                const res = await authFetch(`/api/coach/clients/${clientId}/applications/${app.id}`, { method: "DELETE" })
                                const j = await res.json().catch(() => ({}))
                                if (!res.ok || !j?.ok) return j?.error || `Couldn't delete the job (${res.status})`
                                void loadAll({ silent: true })
                                return null
                              }}
                            />
                          )}
                        </div>
    )
  }

  const TABS: { id: Tab; label: string }[] = [
    { id: "dashboard", label: "Dashboard" },
    { id: "tracker", label: "Job Tracker" },
    { id: "source", label: "Source a Job" },
    { id: "lanes", label: "Lanes" },
    { id: "notes", label: "Notes" },
    { id: "tasks", label: "Tasks" },
    { id: "analysis", label: "Profile & Personas" },
    { id: "engagements", label: "Engagements" },
    { id: "workbooks", label: "Workbooks" },
    { id: "practice", label: "Practice" },
    { id: "library", label: "Library" },
    { id: "communications", label: "Communications" },
    { id: "history", label: "History" },
  ]

  // A job the coach sourced is one job: its tracker row and its recommendation
  // are shown together under From You, so Their Applications leaves it out.
  // Before, the row sat in Their Applications and the note in From You.
  const recAppIds = useMemo(
    () => new Set(coachRecs.map((r) => r.application_id).filter((id): id is string => !!id)),
    [coachRecs],
  )
  const appById = useMemo(() => new Map(clientApps.map((a) => [a.id, a])), [clientApps])

  // Closed and Not Interested jobs are hidden from both lists until "Show
  // hidden" is on; the coach sees who hid each one (client or coach).
  const [showHidden, setShowHidden] = useState(false)
  const hiddenCount = useMemo(() => clientApps.filter((a) => isHiddenStatus(a.application_status)).length, [clientApps])
  const shown = useCallback((a: ClientApplication | undefined) => !a || showHidden || !isHiddenStatus(a.application_status), [showHidden])

  const filteredApps = useMemo(() => {
    const theirApps = clientApps.filter((a) => !recAppIds.has(a.id) && shown(a))
    if (statusFilter === "all") return theirApps
    return theirApps.filter((a) => a.application_status === statusFilter)
  }, [clientApps, recAppIds, statusFilter, shown])

  // A status tile counts every job, so its filter applies to From You too.
  const visibleRecs = useMemo(() => {
    const recs = coachRecs.filter((r) => shown(r.application_id ? appById.get(r.application_id) : undefined))
    if (statusFilter === "all") return recs
    return recs.filter((r) => {
      const app = r.application_id ? appById.get(r.application_id) : undefined
      return app?.application_status === statusFilter
    })
  }, [coachRecs, appById, statusFilter, shown])

  // One click from a row: Closed, Not interested, or Restore. Same endpoint
  // as the status pill, so the history records the coach as the one who set it.
  async function quickStatus(app: ClientApplication, next: string) {
    const prev = app.application_status
    setClientApps((cur) => cur.map((a) => (a.id === app.id ? { ...a, application_status: next as ApplicationStatus, hidden: undefined } : a)))
    const res = await authFetch(`/api/coach/clients/${clientId}/applications/${app.id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status: next }),
    })
    if (!res.ok) {
      setClientApps((cur) => cur.map((a) => (a.id === app.id ? { ...a, application_status: prev as ApplicationStatus } : a)))
      return
    }
    void loadAll({ silent: true })
  }

  function handleTileClick(filterStatus: StatusFilter) {
    setStatusFilter(filterStatus)
    setTab("tracker")
  }

  async function handleRemoveClient() {
    if (!confirm(`Remove ${clientProfile?.name || clientProfile?.email || "this client"} from your roster? This frees your seat and removes them from your dashboard. Their account is preserved and can be restored by an admin.`)) {
      return
    }
    setRemovingClient(true)
    try {
      const res = await authFetch(`/api/coach/clients/${clientId}`, { method: "DELETE" })
      if (res.ok) {
        router.push("/dashboard/coach/clients")
      } else {
        const j = await res.json().catch(() => ({}))
        alert(j?.error || "Failed to remove client.")
      }
    } catch {
      alert("Network error removing client.")
    } finally {
      setRemovingClient(false)
    }
  }

  // Send (or re-send) the deferred SIGNAL invite. The account already exists
  // (create-client provisioned it); this endpoint generates the magic link,
  // emails it, stamps invited_at, and writes the audit trail. Re-send-capable
  // (no 409). On success we flip invited_at locally so the badge/button update
  // without a reload. Mirrors the prospect send-invite handler.
  async function handleSendInvite() {
    if (sendingInvite) return
    setSendingInvite(true)
    setInviteError(null)
    try {
      const res = await authFetch(`/api/coach/clients/${clientId}/send-invite`, {
        method: "POST",
        body: "{}",
      })
      const j = await res.json().catch(() => ({}))
      if (res.ok && j?.ok) {
        setInvitedAt(j.invited_at ?? new Date().toISOString())
      } else {
        setInviteError(j?.error || "Couldn't send invite. Try again")
      }
    } catch {
      setInviteError("Network error. Try again")
    } finally {
      setSendingInvite(false)
    }
  }

  if (loading) return <LoadingShell />

  if (error) return <p style={{ color: T.ERROR, fontSize: TYPE.secondary }}>{error}</p>

  return (
    <div>
      {/* Back link sits above the persistent header strip so it doesn't
          eat one of the four action button slots in the strip. */}
      {/* Context-aware back-link (Commit 2.4.1).
          - Dashboard tab → roster (one level up: this is the client's "home")
          - Any other tab → this client's Dashboard (one level up: clears
            the tab param to /dashboard/coach/clients/[id], which lands on
            the default tab — future-proof if the default ever changes).
          Defensive fallback "Back to Client Details" covers the race where
          clientProfile is still loading; reads as deliberate copy. */}
      {(() => {
        const onDashboard = tab === "dashboard"
        const name = clientProfile?.name?.trim() || ""
        const label = onDashboard
          ? "← Back to My Clients"
          : `← Back to ${name || "Client Details"}`
        const href = onDashboard
          ? "/dashboard/coach/clients"
          : `/dashboard/coach/clients/${clientId}`
        return (
          <a
            href={href}
            style={{
              fontSize: TYPE.secondary,
              fontWeight: 600,
              color: T.INK_EMPHASIS,
              textDecoration: "none",
              display: "inline-block",
              marginBottom: 18,
              letterSpacing: 0.2,
            }}
          >
            {label}
          </a>
        )
      })()}

      {/* Persistent header strip — visible on every tab including dashboard. */}
      {clientProfile && (
        <ClientHeaderStrip
          profile={{
            id: clientProfile.id,
            name: clientProfile.name,
            email: clientProfile.email,
            job_type: (clientProfile as any).job_type ?? null,
            target_roles: (clientProfile as any).target_roles ?? null,
            target_locations: (clientProfile as any).target_locations ?? null,
            timeline: (clientProfile as any).timeline ?? null,
            // accepted_at = when the coach-client invite was accepted.
            // Falls back to client_profiles.created_at only as a last
            // resort for legacy links that pre-date the invite flow.
            engagement_started_at: acceptedAt ?? (clientProfile as any).created_at ?? null,
          }}
          lifecycleStatus={lifecycleStatus}
          nightlySearch={nightlySearch}
          getToken={getToken}
          invitedAt={invitedAt}
          onSendInvite={handleSendInvite}
          sendingInvite={sendingInvite}
          inviteError={inviteError}
          onAddNote={() => setAddNoteOpen(true)}
          onAddTask={() => setAddTaskOpen(true)}
          onMessage={coachClientId ? () => setMessageOpen(true) : undefined}
          onSourceJob={() => setTab("source")}
          onRemoveClient={() => {
            if (!removingClient) handleRemoveClient()
          }}
          onLifecycleStatusChange={setLifecycleStatus}
        />
      )}

      {/* Client Information — read-only capture card (arc 1), below the header
          strip and above the tab nav so it's always-visible header content.
          Data mapping lives in buildClientInfoGroups (not inside InfoCard). */}
      {clientProfile && (
        <InfoCard title="Client Information" groups={buildClientInfoGroups(capture, clientProfile)} />
      )}

      {/* Tab bar.
          IT SCROLLS ITSELF, rather than spilling. Eleven tabs is 1386px of row;
          with the default `overflow: visible` that width propagated up through
          <main> and the whole client record scrolled sideways at phone width,
          which is the same complaint as the nav that would not collapse. The
          tabs keep one row and take a swipe; `flexShrink: 0` on each button
          stops flex squeezing "Profile & Personas" into two lines instead. */}
      <div style={{
        display: "flex", gap: 6, marginBottom: 28, borderBottom: `1px solid ${T.BORDER_SOFT}`,
        paddingBottom: 12, overflowX: "auto", overflowY: "hidden", minWidth: 0,
        scrollbarWidth: "thin", WebkitOverflowScrolling: "touch",
      }}>
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            style={{
              fontSize: TYPE.secondary, fontWeight: 900, padding: "8px 16px", borderRadius: 10, cursor: "pointer",
              flexShrink: 0, whiteSpace: "nowrap",
              border: tab === t.id ? `1px solid rgba(254,176,106,0.35)` : `1px solid ${T.BORDER_SOFT}`,
              background: tab === t.id ? "rgba(254,176,106,0.08)" : T.GLASS,
              color: tab === t.id ? T.INK_EMPHASIS : T.MUTED,
              transition: "background 120ms ease, color 120ms ease, border-color 120ms ease",
            }}
            onMouseEnter={(e) => {
              if (tab !== t.id) {
                ;(e.currentTarget.style as any).background = T.BORDER_SOFT
                ;(e.currentTarget.style as any).color = T.TEXT
              }
            }}
            onMouseLeave={(e) => {
              if (tab !== t.id) {
                ;(e.currentTarget.style as any).background = T.GLASS
                ;(e.currentTarget.style as any).color = T.MUTED
              }
            }}
          >
            {t.label}
          </button>
        ))}

        {/* NETWORKING IS A LINK, NOT A TAB, and the arrow says so.
            Every tab beside it renders in this page's dark shell. The
            networking screens are the light redesign, so embedding them here
            would mean either white cards on the dark ground or a second copy
            of four components that would drift from the client's within a
            release. Sending the coach to the client's actual board avoids
            both: there is one networking UI, and coach and client are looking
            at the same one. app/dashboard/layout.tsx lights the shell and
            puts the way back at the top. */}
        <a
          href={`/dashboard/network?client_profile_id=${encodeURIComponent(clientId)}`}
          style={{
            fontSize: TYPE.secondary, fontWeight: 900, padding: "8px 16px", borderRadius: 10,
            border: `1px solid ${T.BORDER_SOFT}`,
            background: T.GLASS,
            color: T.MUTED,
            textDecoration: "none",
            display: "inline-flex", alignItems: "center", gap: 6,
            transition: "background 120ms ease, color 120ms ease",
          }}
          onMouseEnter={(e) => {
            ;(e.currentTarget.style as any).background = T.BORDER_SOFT
            ;(e.currentTarget.style as any).color = T.TEXT
          }}
          onMouseLeave={(e) => {
            ;(e.currentTarget.style as any).background = T.GLASS
            ;(e.currentTarget.style as any).color = T.MUTED
          }}
        >
          Networking <span aria-hidden="true">{"↗"}</span>
        </a>

        {/* The Resume Workshop is a full-width workspace for a live session,
            so it opens on its own page, like Networking. Keyed by the
            relationship, which loads with this page. */}
        {coachClientId && (
          <a
            href={`/dashboard/coach/resume-workshop/${encodeURIComponent(coachClientId)}`}
            style={{
              fontSize: TYPE.secondary, fontWeight: 900, padding: "8px 16px", borderRadius: 10,
              border: `1px solid ${T.BORDER_SOFT}`, background: T.GLASS, color: T.MUTED,
              textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0, whiteSpace: "nowrap",
            }}
          >
            Resume Workshop <span aria-hidden="true">{"↗"}</span>
          </a>
        )}
      </div>

      {/* TAB 0 — Dashboard (default landing) */}
      {tab === "dashboard" && (
        <DashboardView
          authFetch={authFetch}
          clientId={clientId}
          coachClientId={coachClientId}
          notesRefreshKey={notesRefreshKey}
          needsAttentionRefreshKey={needsAttentionRefreshKey}
          onTileClick={handleTileClick}
          onNavigateToNotesTab={() => setTab("notes")}
        />
      )}

      {/* TAB 1 — Job Tracker */}
      {tab === "tracker" && (
        <div>
          {/* Section A: From You (collapsible) */}
          <div style={{ marginBottom: 32 }}>
            <div
              onClick={() => setRecsExpanded(!recsExpanded)}
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer", marginBottom: recsExpanded ? 12 : 0 }}
            >
              <div style={{ ...eyebrow, color: T.INK_EMPHASIS }}>
                FROM YOU: COACH RECOMMENDATIONS {visibleRecs.length > 0 && <span style={{ color: T.DIM, fontWeight: 700 }}>({visibleRecs.length})</span>}
              </div>
              <span style={{ fontSize: TYPE.secondary, color: T.DIM }}>{recsExpanded ? "▲" : "▼"}</span>
            </div>
            {!recsExpanded ? null : visibleRecs.length === 0 ? (
              <p style={{ color: T.MUTED, fontSize: TYPE.secondary }}>{coachRecs.length === 0 ? `No recommendations sent yet. Use the "Source a Job" tab to find and send jobs.` : `No ${statusFilter.replace(/_/g, " ")} recommendations.`}</p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {visibleRecs.map((rec) => {
                  const sentDate = rec.created_at
                    ? new Date(rec.created_at).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: "numeric" })
                    : null
                  const priorityLabels: Record<string, string> = { urgent: "Urgent", this_week: "This Week", when_ready: "When Ready", not_recommended: "For Awareness" }
                  const priorityLabel = rec.priority ? priorityLabels[rec.priority] || rec.priority : null

                  // The tracker job this recommendation created. Clicking the
                  // header opens its details, the same block a Their
                  // Applications row opens.
                  const recApp = rec.application_id ? appById.get(rec.application_id) : undefined
                  const recOpen = !!recApp && openAppIds.has(recApp.id)

                  return (
                    <div key={rec.id} id={recApp ? `app-${recApp.id}` : undefined} style={{ ...card, padding: 20, overflow: "visible" }}>
                      {/* Company + title + verdict + posting link */}
                      <div
                        onClick={() => {
                          if (!recApp) return
                          setOpenAppIds((prev) => {
                            const next = new Set(prev)
                            if (next.has(recApp.id)) next.delete(recApp.id)
                            else next.add(recApp.id)
                            return next
                          })
                        }}
                        style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8, cursor: recApp ? "pointer" : "default", userSelect: "none" }}
                      >
                        <span style={{ fontSize: TYPE.body, fontWeight: 950, color: T.TEXT }}>{rec.company || recApp?.company_name}</span>
                        <span style={{ fontSize: TYPE.secondary, color: T.MUTED }}>- {rec.title || recApp?.job_title}</span>
                        {rec.verdict && (
                          <Badge text={rec.verdict} style={DECISION_STYLE[rec.verdict] || { bg: T.BORDER_SOFT, color: T.MUTED }} />
                        )}
                        {recApp?.job_url && (
                          <a
                            href={recApp.job_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            style={{ fontSize: TYPE.secondary, fontWeight: 700, color: T.INK_LINK, textDecoration: "underline" }}
                          >
                            View posting
                          </a>
                        )}
                        {recApp && (
                          <span style={{ marginLeft: "auto", fontSize: TYPE.secondary, color: T.DIM }}>{recOpen ? "▲" : "▼"}</span>
                        )}
                      </div>

                      {/* Sent date + priority pill */}
                      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                        {sentDate && (
                          <span style={{ fontSize: TYPE.secondary, color: T.MUTED }}>
                            <span style={{ fontSize: TYPE.micro, fontWeight: 900, letterSpacing: 1, color: T.DIM, marginRight: 6 }}>SENT</span>
                            {sentDate}
                          </span>
                        )}
                        {priorityLabel && (
                          <span style={{
                            fontSize: TYPE.micro, fontWeight: 900, padding: "2px 8px", borderRadius: 99, letterSpacing: 0.5,
                            ...(PRIORITY_STYLE[rec.priority || ""] || PRIORITY_STYLE.normal),
                          }}>
                            {priorityLabel}
                          </span>
                        )}
                      </div>

                      {/* Inline edit form */}
                      {editingRecId === rec.id ? (
                        <div style={{ marginBottom: 8, padding: 14, background: T.GLASS, borderRadius: 10, border: `1px solid ${T.BORDER_SOFT}` }}>
                          <div style={{ ...eyebrow, color: T.INK_EMPHASIS, fontSize: TYPE.micro, marginBottom: 10 }}>EDIT RECOMMENDATION</div>
                          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                            <div>
                              <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 4, fontSize: TYPE.micro }}>COACHING NOTE</span>
                              <textarea style={{ ...textarea, minHeight: 60 }} value={editRecNote} onChange={(e) => setEditRecNote(e.target.value)} placeholder="Your coaching note..." />
                            </div>
                            <div style={{ display: "flex", gap: 12 }}>
                              <div style={{ flex: 1 }}>
                                <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 4, fontSize: TYPE.micro }}>PRIORITY</span>
                                <select style={{ ...input, ...selectDarkInk, height: 38 }} value={editRecPriority} onChange={(e) => setEditRecPriority(e.target.value)}>
                                  <option value="urgent" style={selectDarkOption}>Urgent</option>
                                  <option value="this_week" style={selectDarkOption}>This Week</option>
                                  <option value="when_ready" style={selectDarkOption}>When Ready</option>
                                  <option value="not_recommended" style={selectDarkOption}>For Awareness</option>
                                </select>
                              </div>
                              <div style={{ flex: 1 }}>
                                <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 4, fontSize: TYPE.micro }}>ACTION</span>
                                <select style={{ ...input, ...selectDarkInk, height: 38 }} value={editRecAction} onChange={(e) => setEditRecAction(e.target.value)}>
                                  <option value="apply" style={selectDarkOption}>Apply</option>
                                  <option value="research_first" style={selectDarkOption}>Research First</option>
                                  <option value="tailor_resume" style={selectDarkOption}>Tailor Resume</option>
                                  <option value="reach_out_first" style={selectDarkOption}>Reach Out First</option>
                                  <option value="hold" style={selectDarkOption}>Hold</option>
                                  <option value="skip" style={selectDarkOption}>Skip</option>
                                </select>
                              </div>
                              <div style={{ flex: 1 }}>
                                <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 4, fontSize: TYPE.micro }}>APPLY BY</span>
                                <input type="date" style={{ ...input, height: 38, colorScheme: "dark" } as React.CSSProperties} value={editRecApplyBy} onChange={(e) => setEditRecApplyBy(e.target.value)} />
                              </div>
                            </div>
                          </div>
                          <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
                            <button
                              disabled={savingRec}
                              onClick={async () => {
                                setSavingRec(true)
                                try {
                                  await authFetch(`/api/coach/recommendations/${rec.id}`, {
                                    method: "PATCH",
                                    body: JSON.stringify({
                                      coaching_note: editRecNote || null,
                                      priority: editRecPriority,
                                      recommended_action: editRecAction,
                                      apply_by_date: editRecApplyBy || null,
                                    }),
                                  })
                                  setCoachRecs(prev => prev.map(r => r.id === rec.id ? { ...r, coaching_note: editRecNote || null, priority: editRecPriority, recommended_action: editRecAction, apply_by: editRecApplyBy || null } : r))
                                  setEditingRecId(null)
                                } catch {}
                                setSavingRec(false)
                              }}
                              style={{ ...btnPrimary, fontSize: TYPE.secondary, padding: "8px 18px", opacity: savingRec ? 0.5 : 1, display: "inline-flex", alignItems: "center", gap: 6 }}
                            >
                              {savingRec && <SavingSpinner />}
                              {savingRec ? "Saving..." : "Save Changes"}
                            </button>
                            <button
                              onClick={() => setEditingRecId(null)}
                              disabled={savingRec}
                              style={{ ...btnSecondary, fontSize: TYPE.secondary, padding: "8px 14px", opacity: savingRec ? 0.5 : 1 }}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          {/* Coaching note (read-only) */}
                          {rec.coaching_note && (
                            <div style={{ marginBottom: 8 }}>
                              <p style={{ fontSize: TYPE.secondary, color: T.MUTED, lineHeight: "18px" }}>
                                <span style={{ color: T.INK_EMPHASIS, fontWeight: 900 }}>Note: </span>
                                {rec.coaching_note}
                              </p>
                            </div>
                          )}

                          {/* Client status + apply by */}
                          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 8 }}>
                            {rec.client_status && (
                              <span style={{ fontSize: TYPE.micro, color: T.DIM }}>
                                Client: <span style={{ color: T.TEXT, fontWeight: 700 }}>{describeClientStatus(rec.client_status)}</span>
                              </span>
                            )}
                            {rec.apply_by && (
                              <span style={{ fontSize: TYPE.micro, color: T.DIM }}>
                                Apply by: <span style={{ color: T.INK_EMPHASIS, fontWeight: 700 }}>{rec.apply_by}</span>
                              </span>
                            )}
                            {rec.recommended_action && (
                              <span style={{ fontSize: TYPE.micro, color: T.DIM }}>
                                Action: <span style={{ color: T.TEXT, fontWeight: 700 }}>{rec.recommended_action.replace(/_/g, " ")}</span>
                              </span>
                            )}
                          </div>

                          {/* Edit button */}
                          <button
                            onClick={() => {
                              setEditingRecId(rec.id)
                              setEditRecNote(rec.coaching_note || "")
                              setEditRecPriority(rec.priority || "this_week")
                              setEditRecAction(rec.recommended_action || "apply")
                              setEditRecApplyBy(rec.apply_by || "")
                            }}
                            style={{ background: "none", border: `1px solid ${T.BORDER_SOFT}`, color: T.MUTED, fontSize: TYPE.micro, fontWeight: 900, borderRadius: 6, padding: "4px 12px", cursor: "pointer" }}
                          >
                            Edit
                          </button>

                          {/* The tracker job: status always visible; the header
                              opens the full details (panel links, posting URL, job
                              description, notes, Delete). */}
                          {recApp && (
                            <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                              <span style={{ fontSize: TYPE.micro, fontWeight: 900, letterSpacing: 1, color: T.DIM }}>CLIENT STATUS</span>
                              <ApplicationStatusEditPill
                                value={recApp.application_status}
                                getToken={getToken}
                                clientProfileId={clientId}
                                applicationId={recApp.id}
                                onChange={(next) => {
                                  setClientApps((prev) =>
                                    prev.map((a) => (a.id === recApp.id ? { ...a, application_status: next as ApplicationStatus } : a)),
                                  )
                                }}
                              />
                            </div>
                          )}
                          {recApp && recOpen && renderAppDetails(recApp)}
                        </>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Section A2: From supporters. Silent when the client has none. */}
          {supporterSuggestions.length > 0 && (
            <div style={{ marginBottom: 32 }}>
              <div style={{ ...eyebrow, color: T.INK_LINK, marginBottom: 12 }}>
                FROM SUPPORTERS <span style={{ color: T.DIM, fontWeight: 700 }}>({supporterSuggestions.length})</span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {supporterSuggestions.map((s) => (
                  <div key={s.id} style={{ ...card, padding: 14, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                    <span style={{ fontSize: TYPE.body, fontWeight: 950, color: T.TEXT }}>{s.company_name}</span>
                    <span style={{ fontSize: TYPE.secondary, color: T.MUTED }}>{s.job_title}</span>
                    <span style={{ fontSize: TYPE.secondary, color: T.DIM }}>Added by {s.added_by_name ?? "a supporter"}</span>
                    <span style={{ fontSize: TYPE.secondary, fontWeight: 800, color: s.status === "pending" ? T.INK_EMPHASIS : T.MUTED }}>
                      {s.status === "pending" ? "Waiting for the client" : s.status === "accepted" ? "Added to the tracker" : "Not added"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Section B: Their Applications */}
          <div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, flexWrap: "wrap", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                <div style={{ ...eyebrow, color: T.INK_LINK }}>THEIR APPLICATIONS</div>
                {hiddenCount > 0 && (
                  <button
                    data-testid="coach-toggle-hidden"
                    onClick={() => setShowHidden((v) => !v)}
                    style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", fontSize: TYPE.micro, fontWeight: 800, color: T.INK_LINK, textDecoration: "underline" }}
                  >
                    {showHidden ? `Hide closed and not interested (${hiddenCount})` : `Show hidden (${hiddenCount})`}
                  </button>
                )}
              </div>
              {statusFilter !== "all" && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: TYPE.micro }}>
                  <span style={{ color: T.DIM }}>Filtered:</span>
                  <span
                    style={{
                      background: "rgba(254,176,106,0.10)",
                      border: "1px solid rgba(254,176,106,0.35)",
                      color: T.INK_EMPHASIS,
                      fontWeight: 900,
                      letterSpacing: 0.6,
                      textTransform: "uppercase",
                      padding: "3px 10px",
                      borderRadius: 999,
                    }}
                  >
                    {statusFilter.replace(/_/g, " ")}
                  </span>
                  <button
                    onClick={() => setStatusFilter("all")}
                    style={{
                      background: "none",
                      border: "none",
                      color: T.INK_EMPHASIS,
                      fontSize: TYPE.micro,
                      fontWeight: 700,
                      cursor: "pointer",
                      padding: 0,
                      textDecoration: "underline",
                    }}
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>
            {filteredApps.length === 0 ? (
              <p style={{ color: T.MUTED, fontSize: TYPE.secondary }}>
                {statusFilter === "all"
                  ? "No applications tracked yet."
                  : `No ${statusFilter.replace(/_/g, " ")} applications.`}
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {filteredApps.map((app) => {
                  const isOpen = openAppIds.has(app.id)
                  const isAnnotating = annotatingAppId === app.id
                  return (
                    // overflow: "visible" overrides the card's default
                    // overflow:hidden so ApplicationStatusEditPill
                    // dropdowns on bottom-of-list cards aren't clipped
                    // at the card boundary (same bug class as Coach
                    // Home My Clients section, surfaced by 6.2 smoke).
                    // v1.1 portal refactor will eliminate this need.
                    <div key={app.id} id={`app-${app.id}`} style={{ ...card, padding: 18, overflow: "visible" }}>
                      {/* Clickable header row */}
                      <div
                        onClick={() => {
                          setOpenAppIds((prev) => {
                            const next = new Set(prev)
                            if (next.has(app.id)) next.delete(app.id)
                            else next.add(app.id)
                            return next
                          })
                        }}
                        style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", cursor: "pointer", userSelect: "none" }}
                      >
                        <span style={{ fontSize: TYPE.body, fontWeight: 950, color: T.TEXT }}>{app.company_name}</span>
                        <span style={{ fontSize: TYPE.secondary, color: T.MUTED }}>- {app.job_title}</span>
                        {app.added_by_role === "supporter" && (
                          <span style={{ fontSize: TYPE.secondary, color: T.DIM }}>Added by {app.added_by_name ?? "a supporter"}</span>
                        )}
                        {app.added_by_role === "coach" && (
                          <span style={{ fontSize: TYPE.secondary, color: T.DIM }}>Added by coach</span>
                        )}
                        <ApplicationStatusEditPill
                          value={app.application_status}
                          getToken={getToken}
                          clientProfileId={clientId}
                          applicationId={app.id}
                          onChange={(next) => {
                            // Optimistic local update — the row's status pill
                            // reflects the new value immediately; reload is on
                            // the next data fetch. signal_applications_status_history
                            // write happens server-side and feeds R3/R4/R5
                            // signals on Coach Home + Client Dashboard
                            // (Phase 3.0 heuristic engine).
                            setClientApps((prev) =>
                              prev.map((a) =>
                                a.id === app.id ? { ...a, application_status: next as ApplicationStatus } : a,
                              ),
                            )
                          }}
                        />
                        {app.signal_decision && (
                          <Badge text={app.signal_decision} style={DECISION_STYLE[app.signal_decision] || { bg: T.BORDER_SOFT, color: T.MUTED }} />
                        )}
                        {app.signal_score !== null && (
                          <span style={{ fontSize: TYPE.micro, color: T.DIM }}>Score: {app.signal_score}</span>
                        )}
                        {isHiddenStatus(app.application_status) && app.hidden && (
                          <span data-testid="coach-hidden-by" style={{ fontSize: TYPE.micro, color: T.DIM }}>
                            {app.application_status === "not_interested" ? "Not interested" : "Closed"} {hiddenByLine(app.hidden, "coach")}
                          </span>
                        )}
                        <span style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 12 }} onClick={(e) => e.stopPropagation()}>
                          {isHiddenStatus(app.application_status) ? (
                            <button data-testid="coach-restore-job" onClick={() => void quickStatus(app, app.hidden?.restore_to || "saved")} style={rowQuietBtn}>
                              Restore
                            </button>
                          ) : (
                            <>
                              <button data-testid="coach-mark-closed" onClick={() => void quickStatus(app, "closed")} style={rowQuietBtn}>Closed</button>
                              <button data-testid="coach-mark-not-interested" onClick={() => void quickStatus(app, "not_interested")} style={rowQuietBtn}>Not interested</button>
                            </>
                          )}
                        </span>
                        <span style={{ fontSize: TYPE.secondary, color: T.DIM }}>{isOpen ? "▲" : "▼"}</span>
                      </div>

                      {/* Expanded content (shared with the From You card) */}
                      {isOpen && renderAppDetails(app)}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2 — Source a Job */}
      {tab === "source" && (
        // Full content width. This was capped at 700px, which is a reading
        // measure, but step 3 is a two-column grid of result cards and 700
        // gave each one about 340px with the rest of the page empty.
        <div>
          <div style={{ ...eyebrow, color: T.INK_EMPHASIS, marginBottom: 16 }}>SOURCE A JOB FOR {clientProfile?.name?.toUpperCase() || "CLIENT"}</div>

          {jobQueueMatchIds.length > 0 && (
            <div style={{ ...card, padding: "12px 16px", marginBottom: 16, borderColor: T.ORANGE_BORDER, background: T.WARNING_BG, fontSize: TYPE.secondary, color: T.TEXT }}>
              From the Job Queue: title, company, link and the posting&apos;s description are filled in. Check the description, run the analysis, then send it:
              the job is marked <strong>Fit</strong> for this client when it reaches their tracker.
            </div>
          )}

          {fromFlagId && (
            <div style={{ ...card, padding: "12px 16px", marginBottom: 16, borderColor: T.ORANGE_BORDER, background: T.WARNING_BG, fontSize: TYPE.secondary, color: T.TEXT }}>
              From a JobFit flag: title, company, link, description and persona are filled in. Run the analysis again, then send it.
              The flag is marked sent when the job reaches the client&apos;s tracker.
            </div>
          )}

          {laneResultId && (
            <div
              style={{
                ...card, padding: "12px 16px", marginBottom: 16,
                borderColor: T.ORANGE_BORDER, background: T.WARNING_BG,
                fontSize: TYPE.secondary, color: T.TEXT,
              }}
            >
              From a lane result. Title, company and link are filled in.{" "}
              <strong>Paste the job description</strong> to score it: the job board only supplies a
              two-sentence summary, which is not enough to score against.
              {sourceUrl && (
                <>
                  {" "}
                  <a href={sourceUrl} target="_blank" rel="noopener noreferrer" style={{ color: T.INK_LINK, fontWeight: 800 }}>
                    Open posting ↗
                  </a>
                </>
              )}
              <div style={{ color: T.DIM, fontSize: TYPE.secondary, marginTop: 6 }}>
                This job stays in the lane queue until you send it to the client.
              </div>
            </div>
          )}

          {/* Step indicator */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 24 }}>
            {[
              { n: 1, label: "Job Details", done: sourceJD.length > 50 },
              { n: 2, label: "Run Analysis", done: !!runResult },
              { n: 3, label: "Review Results", done: showAnnotation },
              { n: 4, label: "Send to Client", done: sendSuccess },
            ].map((step, i) => (
              <React.Fragment key={step.n}>
                {i > 0 && (
                  <div style={{
                    flex: 1, height: 1,
                    background: step.done ? T.WRN_ORANGE : T.BORDER,
                  }} />
                )}
                <div style={{
                  width: 24, height: 24, borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: TYPE.micro, fontWeight: 900,
                  background: step.done ? T.WRN_ORANGE : T.BORDER_SOFT,
                  color: step.done ? "#04060F" : T.DIM,
                  flexShrink: 0,
                }}>
                  {step.done ? "✓" : step.n}
                </div>
                <span style={{ fontSize: TYPE.label, fontWeight: 700, color: step.done ? T.INK_EMPHASIS : T.DIM, whiteSpace: "nowrap" }}>{step.label}</span>
              </React.Fragment>
            ))}
          </div>

          {/* STEP 1 — Job Details (always visible) */}
          <div style={{ marginBottom: 24 }}>
            {/* URL fetch block */}
            <div style={{ ...card, padding: 24, marginBottom: 20 }}>
              <div style={{ ...eyebrow, color: T.INK_LINK, fontSize: TYPE.micro, marginBottom: 10 }}>FETCH FROM URL</div>
              <div style={{ display: "flex", gap: 10 }}>
                <input
                  type="url"
                  style={{
                    ...input,
                    flex: 1,
                    opacity: fetchingUrl ? 0.5 : 1,
                    pointerEvents: fetchingUrl ? "none" : "auto",
                    transition: "opacity 120ms ease",
                  }}
                  placeholder="Paste job posting URL..."
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                />
                <button
                  onClick={fetchUrl}
                  disabled={fetchingUrl || !sourceUrl.trim()}
                  style={{ ...btnSecondary, fontSize: TYPE.secondary, padding: "0 18px", whiteSpace: "nowrap", opacity: fetchingUrl ? 0.5 : 1, display: "inline-flex", alignItems: "center", gap: 6 }}
                >
                  {fetchingUrl && <SavingSpinner />}
                  {fetchingUrl ? "Fetching..." : "Fetch JD"}
                </button>
              </div>
              <p style={{ fontSize: TYPE.micro, color: T.DIM, marginTop: 8 }}>
                LinkedIn, Greenhouse, Lever, Workday, and most ATS URLs supported
              </p>
            </div>

            {/* Blocked-site popup — mirrors the D2C JobFit flow. Explains the
                cut/paste workaround, offers to open the posting in a new window
                (window.open stays on the button click so popup blockers allow
                it), then reveals the paste helper below once dismissed. */}
            {showBlockedPopup && (
              <div
                style={{
                  position: "fixed",
                  inset: 0,
                  zIndex: 1000,
                  background: "rgba(0,0,0,0.6)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 20,
                }}
              >
                <div style={{ ...card, padding: 28, maxWidth: 460, width: "100%", textAlign: "center" }}>
                  <div style={{ ...eyebrow, color: T.INK_EMPHASIS, fontSize: TYPE.micro, marginBottom: 10 }}>PASTE THE POSTING</div>
                  <div style={{ fontSize: 18, fontWeight: 900, color: T.TEXT, marginBottom: 12 }}>
                    We couldn't read this job posting
                  </div>
                  <p style={{ fontSize: TYPE.secondary, color: T.MUTED, lineHeight: "20px", marginBottom: 20, textAlign: "left" }}>
                    This site blocks automated access to its job postings. To continue, open the
                    posting, copy the whole page, and paste it below.
                  </p>
                  <div style={{ display: "flex", gap: 10 }}>
                    <button
                      onClick={() => { window.open(sourceUrl.trim(), "_blank"); setShowBlockedPopup(false) }}
                      style={{ ...btnPrimary, flex: 1, fontSize: TYPE.secondary, padding: "11px 16px" }}
                    >
                      Open Job Posting
                    </button>
                    <button
                      onClick={() => setShowBlockedPopup(false)}
                      style={{ ...btnSecondary, flex: 1, fontSize: TYPE.secondary, padding: "11px 16px" }}
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Paste helper: any site we couldn't read */}
            {showLinkedInHelper && !showBlockedPopup && (
              <div style={{
                background: "rgba(253,186,40,0.08)", border: "1px solid rgba(253,186,40,0.3)",
                borderRadius: 14, padding: 20, marginBottom: 20,
              }}>
                <div style={{ ...eyebrow, color: T.INK_EMPHASIS, fontSize: TYPE.micro, marginBottom: 8 }}>PASTE MANUALLY</div>
                <p style={{ fontSize: TYPE.secondary, color: T.MUTED, marginBottom: 12, lineHeight: "18px" }}>
                  This site blocks automated access. Open the job posting in your browser, select all the text (Ctrl+A / Cmd+A), copy it, and paste it below.
                </p>
                <textarea
                  style={{
                    ...textarea,
                    minHeight: 120,
                    marginBottom: 10,
                    opacity: fetchingUrl ? 0.5 : 1,
                    pointerEvents: fetchingUrl ? "none" : "auto",
                    transition: "opacity 120ms ease",
                  }}
                  placeholder="Paste the full job page text here..."
                  value={linkedInPasteText}
                  onChange={(e) => setLinkedInPasteText(e.target.value)}
                />
                <button
                  onClick={parseLinkedInPaste}
                  disabled={fetchingUrl || !linkedInPasteText.trim()}
                  style={{ ...btnSecondary, fontSize: TYPE.secondary, padding: "8px 18px", opacity: fetchingUrl || !linkedInPasteText.trim() ? 0.5 : 1, display: "inline-flex", alignItems: "center", gap: 6 }}
                >
                  {fetchingUrl && <SavingSpinner />}
                  {fetchingUrl ? "Parsing..." : "Parse Text →"}
                </button>
              </div>
            )}

            {/* Error from fetch/parse */}
            {runError && (
              <div style={{ marginBottom: 14, padding: 12, background: "rgba(248,113,113,0.1)", border: "1px solid rgba(248,113,113,0.3)", borderRadius: 10 }}>
                <span style={{ fontSize: TYPE.secondary, color: T.ERROR, fontWeight: 700 }}>{runError}</span>
              </div>
            )}

            {/* Manual entry */}
            <div style={{ ...eyebrow, color: T.DIM, fontSize: TYPE.micro, textAlign: "center", marginBottom: 16 }}>OR ENTER MANUALLY</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 5 }}>COMPANY</span>
                <input type="text" style={input} placeholder="Company name" value={sourceCompany} onChange={(e) => setSourceCompany(e.target.value)} />
              </div>
              <div>
                <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 5 }}>JOB TITLE</span>
                <input type="text" style={input} placeholder="Job title" value={sourceTitle} onChange={(e) => setSourceTitle(e.target.value)} />
              </div>
              <div>
                <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 5 }}>JOB APPLICATION URL</span>
                <input type="url" style={input} placeholder="https://... (link where client should apply)" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} />
                <p style={{ fontSize: TYPE.micro, color: T.DIM, marginTop: 4 }}>This link will appear on the client's tracker so they can apply directly</p>
              </div>
              <div>
                <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 5 }}>JOB DESCRIPTION</span>
                <textarea
                  style={{ ...textarea, minHeight: 200 }}
                  placeholder="Paste the full job description here..."
                  value={sourceJD}
                  onChange={(e) => setSourceJD(e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* STEP 2 — Persona + Run Analysis (visible once JD has content) */}
          {sourceJD.length > 50 && (
            <div style={{ ...card, padding: 24, marginBottom: 20 }}>
              <div style={{ ...eyebrow, color: T.INK_EMPHASIS, fontSize: TYPE.micro, marginBottom: 14 }}>STEP 2: SELECT PERSONA & RUN</div>

              {clientPersonas.filter(p => !p.archived_at).length > 0 && (
                <div style={{ marginBottom: 18 }}>
                  <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 10 }}>CLIENT PERSONA</span>
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                    {clientPersonas.filter(p => !p.archived_at).map((p) => (
                      <label key={p.id} style={{
                        display: "flex", alignItems: "center", gap: 8,
                        padding: "10px 16px", borderRadius: 12, cursor: "pointer",
                        border: selectedPersona === p.id ? `1px solid rgba(254,176,106,0.4)` : `1px solid ${T.BORDER_SOFT}`,
                        background: selectedPersona === p.id ? "rgba(254,176,106,0.07)" : T.GLASS,
                      }}>
                        <input
                          type="radio"
                          name="persona"
                          value={p.id}
                          checked={selectedPersona === p.id}
                          onChange={() => setSelectedPersona(p.id)}
                          style={{ accentColor: T.WRN_ORANGE }}
                        />
                        <span style={{ fontSize: TYPE.secondary, fontWeight: 900, color: selectedPersona === p.id ? T.INK_EMPHASIS : T.TEXT }}>
                          {p.name}
                          {p.is_default && <span style={{ fontSize: TYPE.label, color: T.DIM, marginLeft: 6 }}>default</span>}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {runError && (
                <div style={{ marginBottom: 14, padding: 12, background: "rgba(248,113,113,0.1)", border: "1px solid rgba(248,113,113,0.3)", borderRadius: 10 }}>
                  <span style={{ fontSize: TYPE.secondary, color: T.ERROR, fontWeight: 700 }}>{runError}</span>
                </div>
              )}

              <button
                onClick={() => void runDryAnalysis()}
                disabled={running || !selectedPersona}
                style={{
                  ...btnPrimary, fontWeight: 900,
                  width: "100%", opacity: running || !selectedPersona ? 0.5 : 1,
                  display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8,
                }}
              >
                {running && <SavingSpinner />}
                {running ? "Running SIGNAL Analysis..." : "Run SIGNAL Analysis →"}
              </button>
            </div>
          )}

          {/* CONFIRM — only when the posting could not be found in the paste.
              Deliberately between running and results: nothing has been scored
              at this point, and the coach is being asked to look before it is. */}
          {needsConfirm && (
            <div style={{ ...card, padding: 24, marginBottom: 20, borderLeft: `3px solid ${T.WRN_ORANGE}` }}>
              <div style={{ ...eyebrow, color: T.INK_EMPHASIS, fontSize: TYPE.micro, marginBottom: 10 }}>
                CHECK THIS BEFORE SCORING
              </div>
              <p style={{ fontSize: TYPE.body, color: T.TEXT, margin: "0 0 6px 0", fontWeight: 700 }}>
                This looks like a pasted web page rather than a job posting.
              </p>
              <p style={{ fontSize: TYPE.secondary, color: T.MUTED, margin: "0 0 14px 0", lineHeight: "20px" }}>
                {needsConfirm.reason} Scoring a whole page scores whatever else was on it, including
                other jobs in the sidebar. Here is the text that would be scored.
              </p>
              <div style={{
                background: T.GLASS, border: `1px solid ${T.BORDER_SOFT}`, borderRadius: 10,
                padding: "12px 14px", maxHeight: 260, overflowY: "auto", marginBottom: 14,
                fontSize: TYPE.secondary, color: T.TEXT, lineHeight: "20px",
                whiteSpace: "pre-wrap", overflowWrap: "anywhere",
              }}>
                {needsConfirm.text}
              </div>
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                <button
                  onClick={() => void runDryAnalysis(needsConfirm.text)}
                  style={{ ...btnPrimary, fontWeight: 900 }}
                >
                  Score this →
                </button>
                <button
                  onClick={() => { const t = sourceJD; setNeedsConfirm(null); void runDryAnalysis(t) }}
                  style={{
                    padding: "9px 16px", borderRadius: 8, fontSize: TYPE.control, fontWeight: 800,
                    cursor: "pointer", border: `1px solid ${T.BORDER}`, background: "transparent",
                    color: T.TEXT,
                  }}
                >
                  Score my whole paste instead
                </button>
                <button
                  onClick={() => setNeedsConfirm(null)}
                  style={{
                    fontSize: TYPE.secondary, color: T.MUTED, background: "none", border: "none",
                    cursor: "pointer", textDecoration: "underline", padding: "8px 4px",
                  }}
                >
                  Edit the paste
                </button>
              </div>
            </div>
          )}

          {/* STEP 3 — Results (visible once runResult is set) */}
          {runResult !== null && (
            <div style={{ ...card, padding: 24, marginBottom: 20 }}>
              <div style={{ ...eyebrow, color: T.INK_EMPHASIS, fontSize: TYPE.micro, marginBottom: 14 }}>STEP 3: REVIEW RESULTS</div>

              <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", marginBottom: 16 }}>
                {runResult.decision && (
                  <Badge
                    text={runResult.decision}
                    style={DECISION_STYLE[runResult.decision] || { bg: T.BORDER_SOFT, color: T.MUTED }}
                  />
                )}
                {runResult.score !== undefined && (
                  <span style={{ fontSize: TYPE.body, color: T.DIM }}>Score: <span style={{ color: T.TEXT, fontWeight: 900 }}>{runResult.score}</span></span>
                )}
              </div>

              {/* ── ACTION BANNER ── */}
              {((runResult.bullets || runResult.why || []).length > 0 || (runResult.risk || runResult.risk_flags || []).length > 0) && (
                <div style={{
                  borderRadius: 14,
                  background: "linear-gradient(135deg, rgba(254,176,106,0.10) 0%, rgba(81,173,229,0.08) 100%)",
                  border: "1px solid rgba(254,176,106,0.28)",
                  padding: "14px 18px", marginBottom: 16,
                  display: "flex", alignItems: "flex-start", gap: 12,
                }}>
                  <div style={{ fontSize: 18, flexShrink: 0, marginTop: 1 }}>⚡</div>
                  <div>
                    <div style={{ fontSize: TYPE.body, fontWeight: 800, color: T.TEXT, marginBottom: 3 }}>
                      Read this before you apply.
                    </div>
                    <div style={{ fontSize: TYPE.secondary, color: T.MUTED, lineHeight: "18px" }}>
                      Your strengths tell you what to lead with. Your risks tell you what to address.
                      This is how you stand out.
                    </div>
                  </div>
                </div>
              )}

              {/* ── TWO COLUMN WHY / RISK CARDS ── */}
              {(() => {
                const whyBullets: string[] = (runResult.bullets || runResult.why || []).filter(Boolean)
                const riskBullets: string[] = (runResult.risk || runResult.risk_flags || []).filter(Boolean)
                const isPass = String(runResult.decision || "").toLowerCase().includes("pass")
                if (whyBullets.length === 0 && riskBullets.length === 0) return null
                return (
                  <div style={{
                    display: "grid",
                    gridTemplateColumns: whyBullets.length > 0 && riskBullets.length > 0 ? "1fr 1fr" : "1fr",
                    gap: 14, alignItems: "start", marginBottom: 16,
                  }}>
                    {/* WHY CARD */}
                    {whyBullets.length > 0 && (
                      <div style={{
                        // LIGHT, like everything around it. This was
                        // background:#0D1829 with T.TEXT inside it, and T.TEXT
                        // is a variable that now resolves navy, so the bullets
                        // were navy on navy. The card never carried
                        // data-coach-surface="dark", so nothing kept its tokens
                        // dark when the ground flipped.
                        borderRadius: 18, border: `1px solid ${T.SUCCESS_BORDER}`,
                        background: T.CARD, overflow: "hidden", boxShadow: T.SHADOW_POPUP,
                      }}>
                        <div style={{ height: 3, background: "linear-gradient(90deg, #00B3B3, #00757A, #009BFF)" }} />
                        <div style={{
                          padding: "16px 20px 14px", borderBottom: `1px solid ${T.SUCCESS_BORDER}`,
                          background: T.SUCCESS_BG, display: "flex", alignItems: "center", gap: 10,
                        }}>
                          <div style={{
                            width: 32, height: 32, borderRadius: 10, flexShrink: 0,
                            background: T.SUCCESS_BG, border: `1px solid ${T.SUCCESS_BORDER}`,
                            display: "flex", alignItems: "center", justifyContent: "center",
                            fontSize: TYPE.body, color: T.SUCCESS,
                          }}>✦</div>
                          <div>
                            <div style={{ fontSize: TYPE.body, fontWeight: 800, color: T.SUCCESS }}>
                              {isPass ? "Strengths to Remember" : "Why You Are Competitive"}
                            </div>
                            <div style={{ fontSize: TYPE.micro, color: T.DIM, marginTop: 2 }}>
                              Lead with these in your application
                            </div>
                          </div>
                        </div>
                        <div style={{ padding: "14px 18px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
                          {whyBullets.map((bullet: string, i: number) => {
                            const mWhy = bullet.match(/this role relies on (.+?),\s+and you\b/i)
                            const keyword = mWhy ? mWhy[1].trim().toUpperCase() : ""
                            return (
                              <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                                <div style={{
                                  width: 22, height: 22, borderRadius: "50%",
                                  background: T.SUCCESS_BG, border: `1.5px solid ${T.SUCCESS_BORDER}`,
                                  display: "flex", alignItems: "center", justifyContent: "center",
                                  flexShrink: 0, marginTop: 2, fontSize: TYPE.micro, color: T.SUCCESS, fontWeight: 900,
                                }}>✓</div>
                                <div style={{ flex: 1 }}>
                                  {keyword && (
                                    <div style={{
                                      fontSize: TYPE.label, fontWeight: 900, letterSpacing: "1.4px",
                                      textTransform: "uppercase" as const, color: T.SUCCESS, marginBottom: 4,
                                    }}>{keyword} |</div>
                                  )}
                                  <div style={{ fontSize: TYPE.secondary, lineHeight: "19px", color: T.TEXT, fontWeight: 400 }}>
                                    {bullet}
                                  </div>
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}

                    {/* RISK CARD */}
                    {riskBullets.length > 0 && (
                      <div style={{
                        borderRadius: 18, border: `1px solid ${T.ERROR_BORDER}`,
                        background: T.CARD, overflow: "hidden", boxShadow: T.SHADOW_POPUP,
                      }}>
                        <div style={{ height: 3, background: `linear-gradient(90deg, ${T.ERROR}, #E5484D, ${T.WRN_ORANGE})` }} />
                        <div style={{
                          padding: "16px 20px 14px", borderBottom: `1px solid ${T.ERROR_BORDER}`,
                          background: T.ERROR_BG, display: "flex", alignItems: "center", gap: 10,
                        }}>
                          <div style={{
                            width: 32, height: 32, borderRadius: 10, flexShrink: 0,
                            background: T.ERROR_BG, border: `1px solid ${T.ERROR_BORDER}`,
                            display: "flex", alignItems: "center", justifyContent: "center",
                            fontSize: TYPE.body, color: T.ERROR,
                          }}>⚠</div>
                          <div>
                            <div style={{ fontSize: TYPE.body, fontWeight: 800, color: T.ERROR }}>
                              {isPass ? "Why This Is a Pass" : "Your Risks"}
                            </div>
                            <div style={{ fontSize: TYPE.micro, color: T.DIM, marginTop: 2 }}>
                              Address these before you apply
                            </div>
                          </div>
                        </div>
                        <div style={{ padding: "14px 18px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
                          {riskBullets.map((bullet: string, i: number) => (
                            <div key={i} style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
                              <div style={{
                                width: 22, height: 22, borderRadius: "50%",
                                background: T.ERROR_BG, border: `1.5px solid ${T.ERROR_BORDER}`,
                                display: "flex", alignItems: "center", justifyContent: "center",
                                flexShrink: 0, marginTop: 2, fontSize: TYPE.micro, color: T.ERROR, fontWeight: 900,
                              }}>!</div>
                              <div style={{ fontSize: TYPE.secondary, lineHeight: "19px", color: T.TEXT, fontWeight: 400, flex: 1 }}>
                                {bullet}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )
              })()}

              {(runResult.decision === "Pass") && (
                <p style={{ fontSize: TYPE.secondary, color: T.DIM, marginBottom: 16, fontStyle: "italic" }}>
                  Score suggests low fit. Send anyway?
                </p>
              )}

              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <button
                  onClick={() => setShowAnnotation(true)}
                  style={{ ...btnPrimary, fontWeight: 900 }}
                >
                  Add Coaching Note & Send →
                </button>
                {flagSaved === false && (
                  <button
                    onClick={() => setShowFlagBox((v) => !v)}
                    style={{ ...btnSecondary, fontSize: TYPE.secondary }}
                  >
                    Flag this result
                  </button>
                )}
                <button
                  onClick={clearSourceForm}
                  style={{ fontSize: TYPE.secondary, color: T.DIM, background: "none", border: "none", cursor: "pointer", textDecoration: "underline", padding: "8px 4px" }}
                >
                  Discard
                </button>
              </div>

              {flagSaved !== false && (
                <p style={{ fontSize: TYPE.secondary, color: T.TEXT, marginTop: 12 }}>
                  Flagged{flagSaved ? ` as #${flagSaved}` : ""}. Peri has been emailed. Nothing was sent to the client; this result is on the JobFit Flags page.
                </p>
              )}

              {showFlagBox && flagSaved === false && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ ...label, marginBottom: 6 }}>What looks wrong? (optional)</div>
                  <textarea
                    style={{ ...textarea, minHeight: 70 }}
                    value={flagNote}
                    onChange={(e) => setFlagNote(e.target.value)}
                    placeholder="For example: strong fit, should not be Pass. The grad date risk is wrong."
                  />
                  <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
                    <button
                      onClick={flagResult}
                      disabled={flagging}
                      style={{ ...btnPrimary, fontSize: TYPE.secondary, opacity: flagging ? 0.5 : 1 }}
                    >
                      {flagging ? "Saving..." : "Save flag"}
                    </button>
                    <button
                      onClick={() => setShowFlagBox(false)}
                      style={{ fontSize: TYPE.secondary, color: T.DIM, background: "none", border: "none", cursor: "pointer", textDecoration: "underline", padding: "8px 4px" }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 4 — Annotation (visible once showAnnotation is true) */}
          {showAnnotation && (
            <div style={{ ...card, padding: 24, marginBottom: 20 }}>
              <div style={{ ...eyebrow, color: T.INK_EMPHASIS, fontSize: TYPE.micro, marginBottom: 16 }}>STEP 4: COACHING ANNOTATION</div>

              {sendSuccess ? (
                <div style={{ padding: 16, background: "rgba(0,179,179,0.08)", border: "1px solid rgba(0,179,179,0.2)", borderRadius: 10 }}>
                  <span style={{ color: T.SUCCESS, fontWeight: 900, fontSize: TYPE.secondary }}>
                    Sent to {clientProfile?.name || "client"}'s dashboard. Clearing form...
                  </span>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                  <div>
                    <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 8 }}>PRIORITY</span>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {[
                        { val: "urgent", label: "Urgent" },
                        { val: "this_week", label: "This Week" },
                        { val: "when_ready", label: "When Ready" },
                        { val: "not_recommended", label: "Not Recommended" },
                      ].map((p) => (
                        <button
                          key={p.val}
                          onClick={() => setAnnPriority(p.val)}
                          style={{
                            fontSize: TYPE.micro, fontWeight: 900, padding: "6px 14px", borderRadius: 8, cursor: "pointer",
                            textTransform: "uppercase", letterSpacing: 0.8,
                            border: annPriority === p.val ? `1px solid rgba(254,176,106,0.4)` : `1px solid ${T.BORDER_SOFT}`,
                            background: annPriority === p.val ? "rgba(254,176,106,0.1)" : T.GLASS,
                            color: annPriority === p.val ? T.INK_EMPHASIS : T.DIM,
                          }}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 8 }}>RECOMMENDED ACTION</span>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {[
                        { val: "apply", label: "Apply" },
                        { val: "research_first", label: "Research First" },
                        { val: "tailor_resume", label: "Tailor Resume" },
                        { val: "reach_out_first", label: "Reach Out First" },
                        { val: "skip", label: "Skip" },
                      ].map((a) => (
                        <button
                          key={a.val}
                          onClick={() => setAnnAction(a.val)}
                          style={{
                            fontSize: TYPE.micro, fontWeight: 900, padding: "6px 14px", borderRadius: 8, cursor: "pointer",
                            textTransform: "uppercase", letterSpacing: 0.8,
                            border: annAction === a.val ? `1px solid rgba(81,173,229,0.4)` : `1px solid ${T.BORDER_SOFT}`,
                            background: annAction === a.val ? "rgba(81,173,229,0.1)" : T.GLASS,
                            color: annAction === a.val ? T.INK_LINK : T.DIM,
                          }}
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 5 }}>
                      COACHING NOTE{" "}
                      <span style={{ color: annNote.trim().length > 0 && annNote.trim().length < 20 ? T.ERROR : T.DIM, fontWeight: 400 }}>
                        (required, min 20 chars, {annNote.trim().length} entered)
                      </span>
                    </span>
                    <textarea
                      style={{ ...textarea, minHeight: 90 }}
                      placeholder="What should the client know about this role?"
                      value={annNote}
                      onChange={(e) => setAnnNote(e.target.value)}
                    />
                    {annNote.trim().length > 0 && annNote.trim().length < 20 && (
                      <p style={{ fontSize: TYPE.micro, color: T.ERROR, marginTop: 4 }}>{20 - annNote.trim().length} more characters needed</p>
                    )}
                  </div>

                  <div>
                    <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 5 }}>APPLY-BY DATE <span style={{ color: T.DIM, fontWeight: 400 }}>(optional)</span></span>
                    <input
                      type="date"
                      style={{ ...input, colorScheme: "dark" }}
                      value={annApplyBy}
                      onChange={(e) => setAnnApplyBy(e.target.value)}
                    />
                  </div>

                  {runError && (
                    <div style={{ padding: 12, background: "rgba(248,113,113,0.1)", border: "1px solid rgba(248,113,113,0.3)", borderRadius: 10 }}>
                      <span style={{ fontSize: TYPE.secondary, color: T.ERROR, fontWeight: 700 }}>{runError}</span>
                    </div>
                  )}

                  <button
                    onClick={sendToClientDashboard}
                    disabled={sending || annNote.trim().length < 20}
                    style={{
                      ...btnPrimary, background: "#FEB06A", color: "var(--sig-ink-on-bright, #04060F)", fontWeight: 900,
                      width: "100%", opacity: sending || annNote.trim().length < 20 ? 0.5 : 1,
                      display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8,
                    }}
                  >
                    {sending && <SavingSpinner />}
                    {sending ? "Sending..." : "Send to Dashboard ✓"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2b — Lanes: this client's standing searches and their queues.
          Same components as /dashboard/lanes, scoped to one owner — see
          LanesPanel. Sourcing a job by hand (the tab before this one) and a lane
          finding one on a schedule end in the same place, so they sit together. */}
      {tab === "lanes" && (
        <div>
          <div style={{ marginBottom: 18 }}>
            <div style={{ ...eyebrow, color: T.MUTED, marginBottom: 6 }}>Search lanes</div>
            <p style={{ fontSize: TYPE.secondary, color: T.MUTED, margin: 0 }}>
              Standing searches for {clientProfile?.name || "this client"}, run nightly. Score takes a job to
              Source a Job to be scored against their profile; it stays in the queue here until you send it.
            </p>
          </div>
          <LanesPanel
            clientProfileId={clientId}
            clientName={clientProfile?.name || null}
            emptyHint={`No lanes for ${clientProfile?.name || "this client"} yet. Create one and run it to fill this queue.`}
            onScore={({ row, laneResultId: rid }) => {
              setSourceTitle(row.title || "")
              setSourceCompany(row.company || "")
              setSourceUrl(row.apply_url || "")
              // Empty on purpose — the board gives no job description, so this
              // is the one field the coach has to supply.
              setSourceJD("")
              setLaneResultId(rid)
              setRunResult(null); setShowAnnotation(false); setSendSuccess(false); setRunError("")
              setTab("source")
            }}
          />
        </div>
      )}

      {/* TAB 3 — Notes (typed notes feed) */}
      {tab === "notes" && (
        <NotesTab
          authFetch={authFetch}
          clientId={clientId}
          clientName={clientProfile?.name || null}
          refreshKey={notesRefreshKey}
          onAddNote={() => setAddNoteOpen(true)}
        />
      )}

      {/* Tasks for this client. assignee="all" on purpose: the question here
          is "what is outstanding for this person", not "what is on my plate",
          and a co-coach's task is still outstanding. */}
      {tab === "tasks" && (
        <TaskList
          showStatusFilter
          key={tasksRefresh}
          assignee="all"
          client={clientId}
          newTaskClientId={clientId}
          editable
          emptyText="No open tasks for this client."
        />
      )}

      {/* Analyses History tab + section removed in Phase 2 Commit 2.4.
          jobfit_runs table + sourced_by_coach_id column are intentionally
          retained — data preserved, only the surface is gone. */}

      {/* TAB 4 — Profile & Personas */}
      {tab === "analysis" && clientProfile && (
        <ProfilePersonasTab
          clientId={clientId}
          initialProfile={clientProfile}
          initialPersonas={clientPersonas}
          getToken={getToken}
          onChange={loadAll}
        />
      )}

      {/* TAB 5 — Engagements (attached package snapshots) */}
      {tab === "engagements" && (
        <>
          {/* Notes filed under Phase, Deliverable or Milestone, on the
              engagement they are about. Each opens the note on the Notes tab. */}
          <ClientTopicNotes clientId={clientId} refreshKey={notesRefreshKey} />
          <EngagementsTab
            coachClientId={coachClientId}
            clientName={clientProfile?.name || clientProfile?.email || "this client"}
          />
        </>
      )}

      {/* Workbooks — interview workbooks; its content area uses the workbook style */}
      {tab === "workbooks" && (
        <WorkbooksTab
          clientId={clientId}
          clientName={clientProfile?.name || clientProfile?.email || "this client"}
        />
      )}

      {/* Practice — recorded answers and the written feedback on them.
          Next to Workbooks because they are the two things a coach sets and a
          client comes back to, but a separate tab because a practice round is
          a short exchange rather than a document. */}
      {tab === "practice" && <PracticeTab clientId={clientId} />}

      {/* TAB 6 — Library (per-client document links) */}
      {tab === "library" && (
        <LibraryTab
          coachClientId={coachClientId}
          clientName={clientProfile?.name || clientProfile?.email || "this client"}
        />
      )}

      {/* Communications: every email SIGNAL sent this client, as sent */}
      {tab === "communications" && <CommunicationsTab coachClientId={coachClientId} refreshKey={emailsKey} />}

      {/* TAB 7 — History (read-only event timeline) */}
      {tab === "history" && <HistoryTab coachClientId={coachClientId} />}

      {/* Per-job detail side panel — opened from a Job Tracker row's
          "Full Jobfit" / "Positioning" / "Cover Letter" link. Mounted once; slides in on open. */}
      <JobDetailPanel
        open={jobPanelOpen}
        onClose={() => setJobPanelOpen(false)}
        onDeleted={() => { setJobPanelOpen(false); setJobPanelAppId(null); void loadAll({ silent: true }) }}
        clientProfileId={clientId}
        applicationId={jobPanelAppId}
        initialSection={jobPanelSection}
      />

      {/* Add Task, over whichever tab is open. Client, assignee and due date
          are pre-filled and all three stay editable. */}
      {addTaskOpen && (
        <TaskFormModal
          task={null}
          assignees={taskAssignees}
          clients={clientProfile ? [{ id: clientId, name: clientProfile.name || "This client" }] : []}
          presetClientId={clientId}
          presetAssigneeId={meProfileId ?? undefined}
          presetDueAt={tomorrowIso()}
          onClose={() => setAddTaskOpen(false)}
          onSaved={() => setTasksRefresh((n) => n + 1)}
        />
      )}

      {coachClientId && (
        <MessagePanel
          open={messageOpen}
          onClose={() => setMessageOpen(false)}
          coachClientId={coachClientId}
          onSent={() => setEmailsKey((k) => k + 1)}
        />
      )}

      {/* Slide-in Add Note panel — overlays current tab without navigation */}
      <AddNotePanel
        open={addNoteOpen}
        onClose={() => setAddNoteOpen(false)}
        onSaved={() => {
          setNotesRefreshKey((k) => k + 1)
          setNeedsAttentionRefreshKey((k) => k + 1)
        }}
        onSubmit={async (input: NoteSubmitInput) => {
          try {
            const res = await authFetch(`/api/coach/clients/${clientId}/note-feed`, {
              method: "POST",
              body: JSON.stringify(input),
            })
            const j = await res.json().catch(() => null)
            if (!res.ok || !j?.ok) {
              return { ok: false as const, error: j?.error || "Failed to save note" }
            }
            return { ok: true as const }
          } catch {
            return { ok: false as const, error: "Network error" }
          }
        }}
      />
    </div>
  )
}
