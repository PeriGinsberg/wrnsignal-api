"use client"

// Profile & Personas tab on the coach's client view.
// Wires the existing tab UI to the coach API endpoints added 2026-05-07:
//   PATCH /api/coach/clients/[clientId]/profile         — autosave-on-blur for the editable profile fields
//   GET   /api/coach/clients/[clientId]/personas        — list (active + archived)
//   POST  /api/coach/clients/[clientId]/personas        — add new persona
//   PATCH /api/coach/clients/[clientId]/personas/[id]   — rename / set primary / archive / restore / edit resume
//
// Save semantics:
//   • Profile text fields & dropdowns: autosave on blur (text) or change (select)
//   • Persona name: autosave on blur (small field)
//   • Persona resume body: explicit Save button (large blob, autosave is risky)

import React, { useEffect, useMemo, useRef, useState } from "react"
import { SPACE, TYPE } from "../../../../../lib/theme/surfaces"
import { T, input, textarea, btnPrimary, btnSecondary, card, eyebrow, label, selectDarkInk, selectDarkOption } from "../../../../../lib/dashboard-theme"
import { JOB_TYPE_OPTIONS, normalizeJobType } from "../../../../../lib/jobType"
import { SavingSpinner } from "../../SavingSpinner"

// ──────────────────────────────────────────────────────────────
// Types
// ──────────────────────────────────────────────────────────────

export type ClientProfileFull = {
  id: string
  name: string | null
  email: string | null
  job_type: string | null
  target_roles: string | null
  target_locations: string | null
  timeline: string | null
  // Optional: carried by the route's select("*") + the parent's clientProfile
  // at runtime; optional on the type so the parent assignment is unaffected.
  preferred_locations?: string | null
  phone?: string | null
  linkedin_url?: string | null
  education_status?: string | null
  university?: string | null
  grad_date?: string | null
  coach_notes_avoid: string | null
  coach_notes_strengths: string | null
  coach_notes_concerns: string | null
  profile_complete: boolean
}

export type ClientPersonaFull = {
  id: string
  profile_id: string
  name: string
  resume_text: string
  is_default: boolean
  display_order: number
  persona_version: number
  archived_at: string | null
  created_at: string
  updated_at: string
}

type SaveState = "idle" | "saving" | "saved" | "error"

type EditableField =
  | "name"
  | "job_type"
  | "target_roles"
  | "target_locations"
  | "timeline"
  | "phone"
  | "linkedin_url"
  | "education_status"
  | "university"
  | "grad_date"
  | "coach_notes_avoid"
  | "coach_notes_strengths"
  | "coach_notes_concerns"

// Single source of truth for which profile fields the draft-then-Save form
// manages. Used for draft init, the dirty check, and the changed-only PATCH body.
const EDITABLE_FIELDS: EditableField[] = [
  "name",
  "job_type",
  "target_roles",
  "target_locations",
  "timeline",
  "phone",
  "linkedin_url",
  "education_status",
  "university",
  "grad_date",
  "coach_notes_avoid",
  "coach_notes_strengths",
  "coach_notes_concerns",
]

type Props = {
  clientId: string
  initialProfile: ClientProfileFull
  initialPersonas: ClientPersonaFull[]
  getToken: () => Promise<string | null>
  /** Refetch parent state (other tabs depend on personas list) */
  onChange: () => void | Promise<void>
}

// ──────────────────────────────────────────────────────────────
// Tiny UI primitives
// ──────────────────────────────────────────────────────────────

function SaveIndicator({ state }: { state: SaveState }) {
  if (state === "idle") return null
  const text = state === "saving" ? "Saving…" : state === "saved" ? "Saved" : "Error — retry"
  const color = state === "error" ? T.ERROR : state === "saved" ? T.SUCCESS : T.DIM
  return <span style={{ fontSize: TYPE.micro, color, marginLeft: 8 }}>{text}</span>
}

function FieldRow({ labelText, children }: { labelText: string; children: React.ReactNode }) {
  return (
    <div>
      <div style={{ marginBottom: 5 }}>
        <span style={{ ...label, color: T.INK_LINK }}>{labelText.toUpperCase()}</span>
      </div>
      {children}
    </div>
  )
}

function ReadOnlyRow({ labelText, value }: { labelText: string; value: string | null }) {
  return (
    <div>
      <div style={{ ...eyebrow, fontSize: TYPE.micro, color: T.DIM, marginBottom: 3 }}>{labelText.toUpperCase()}</div>
      <div style={{ fontSize: TYPE.secondary, color: value ? T.TEXT : T.DIM }}>{value || "—"}</div>
    </div>
  )
}

// ──────────────────────────────────────────────────────────────
// Component
// ──────────────────────────────────────────────────────────────

export default function ProfilePersonasTab({
  clientId,
  initialProfile,
  initialPersonas,
  getToken,
  onChange,
}: Props) {
  // Server-confirmed state, mirrored locally so saves are reflected immediately
  const [profile, setProfile] = useState<ClientProfileFull>(initialProfile)
  const [personas, setPersonas] = useState<ClientPersonaFull[]>(initialPersonas)

  // Sync local state when parent reloads
  useEffect(() => { setProfile(initialProfile) }, [initialProfile])
  useEffect(() => { setPersonas(initialPersonas) }, [initialPersonas])

  // ── Profile drafts + explicit save (Option B: draft-then-Save) ──
  const initDrafts = (p: ClientProfileFull): Record<EditableField, string> => ({
    name: p.name ?? "",
    job_type: p.job_type ?? "",
    target_roles: p.target_roles ?? "",
    target_locations: p.target_locations ?? "",
    timeline: p.timeline ?? "",
    phone: p.phone ?? "",
    linkedin_url: p.linkedin_url ?? "",
    education_status: p.education_status ?? "",
    university: p.university ?? "",
    grad_date: p.grad_date ?? "",
    coach_notes_avoid: p.coach_notes_avoid ?? "",
    coach_notes_strengths: p.coach_notes_strengths ?? "",
    coach_notes_concerns: p.coach_notes_concerns ?? "",
  })
  const [drafts, setDrafts] = useState<Record<EditableField, string>>(() => initDrafts(initialProfile))
  // Re-init drafts ONLY when the client actually changes (profile.id) — NOT on
  // every initialProfile reference change. A same-client refetch (a persona
  // action → onChange → loadAll re-passes a new initialProfile object) must not
  // wipe the coach's unsaved profile drafts. The `profile` mirror still
  // re-syncs on its own effect above, so read-only Email + the dirty baseline
  // reflect server truth regardless.
  const lastProfileId = useRef(initialProfile.id)
  useEffect(() => {
    if (initialProfile.id !== lastProfileId.current) {
      lastProfileId.current = initialProfile.id
      setDrafts(initDrafts(initialProfile))
    }
  }, [initialProfile])

  // One block-level save state for the whole profile form — the coach sees a
  // single Save control, not seven per-field indicators.
  const [profileSaveState, setProfileSaveState] = useState<"idle" | "saving" | "error">("idle")
  const [nameError, setNameError] = useState<string | null>(null)

  const isDirty = useMemo(
    () => EDITABLE_FIELDS.some((f) => (drafts[f] ?? "") !== (profile[f] ?? "")),
    [drafts, profile],
  )

  async function saveProfile() {
    // Build a body of ONLY changed fields (endpoint accepts multi-field bodies).
    const changed: Record<string, string> = {}
    for (const f of EDITABLE_FIELDS) {
      if ((drafts[f] ?? "") !== (profile[f] ?? "")) changed[f] = drafts[f]
    }
    if (Object.keys(changed).length === 0) return
    // Name may not be blanked — empty → null would wipe the client's name.
    if ("name" in changed && !changed.name.trim()) {
      setNameError("Name can't be empty.")
      return
    }
    setNameError(null)
    setProfileSaveState("saving")
    try {
      const token = await getToken()
      if (!token) throw new Error("No auth token")
      const res = await fetch(`/api/coach/clients/${clientId}/profile`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(changed),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => null)
        throw new Error(j?.error || `Save failed (${res.status})`)
      }
      const j = await res.json()
      setProfile(j.profile)             // mirror = saved truth
      setDrafts(initDrafts(j.profile))  // drafts now clean
      setProfileSaveState("idle")
      try { await onChange() } catch {} // refresh parent (header name, etc.)
    } catch (e) {
      // Keep drafts so the coach can retry without losing their edits.
      console.warn("[ProfilePersonasTab] saveProfile error:", (e as Error).message)
      setProfileSaveState("error")
    }
  }

  // Multi-select job_type. 'Any' is mutually exclusive (selecting 'Any' clears
  // the rest; selecting a specific removes 'Any'). Updates drafts only; the
  // change is committed with the rest of the form on Save.
  function toggleJobType(opt: string) {
    const cur = new Set((drafts.job_type || "").split(",").map((s) => s.trim()).filter(Boolean))
    let next: string[]
    if (opt === "Any") {
      next = cur.has("Any") ? [] : ["Any"]
    } else if (cur.has(opt)) {
      cur.delete(opt); next = Array.from(cur)
    } else {
      cur.delete("Any"); cur.add(opt); next = Array.from(cur)
    }
    const value = normalizeJobType(next).value ?? ""
    setDrafts((d) => ({ ...d, job_type: value }))
  }

  // ── Personas ──
  // Sort: active default first, then other active by created_at desc, then archived (newest first)
  const sortedPersonas = useMemo(() => {
    const active = personas.filter((p) => !p.archived_at)
    const archived = personas.filter((p) => !!p.archived_at)
    active.sort((a, b) => {
      if (a.is_default !== b.is_default) return a.is_default ? -1 : 1
      return (b.created_at || "").localeCompare(a.created_at || "")
    })
    archived.sort((a, b) => (b.archived_at || "").localeCompare(a.archived_at || ""))
    return { active, archived }
  }, [personas])

  const [showArchived, setShowArchived] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [editingResumeId, setEditingResumeId] = useState<string | null>(null)
  // per-persona action state for transient indicators
  const [personaSaveStates, setPersonaSaveStates] = useState<Record<string, SaveState>>({})

  function setPersonaSaveState(id: string, s: SaveState) {
    setPersonaSaveStates((prev) => ({ ...prev, [id]: s }))
    if (s === "saved") {
      setTimeout(() => {
        setPersonaSaveStates((prev) => ({ ...prev, [id]: "idle" }))
      }, 2000)
    }
  }

  async function refreshPersonas() {
    try {
      const token = await getToken()
      if (!token) return
      const res = await fetch(`/api/coach/clients/${clientId}/personas`, {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (res.ok) {
        const j = await res.json()
        setPersonas(j.personas || [])
      }
    } catch {}
    // Tell parent so its clientPersonas (used by other tabs) updates too
    try { await onChange() } catch {}
  }

  async function patchPersona(id: string, body: Record<string, any>): Promise<boolean> {
    setPersonaSaveState(id, "saving")
    try {
      const token = await getToken()
      if (!token) throw new Error("No auth token")
      const res = await fetch(`/api/coach/clients/${clientId}/personas/${id}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => null)
        throw new Error(j?.error || `Save failed (${res.status})`)
      }
      await refreshPersonas()
      setPersonaSaveState(id, "saved")
      return true
    } catch (e) {
      console.warn("[ProfilePersonasTab] patchPersona error:", (e as Error).message)
      setPersonaSaveState(id, "error")
      return false
    }
  }

  // ── Add-persona form state ──
  const [newName, setNewName] = useState("")
  const [newResume, setNewResume] = useState("")
  const [resumeTab, setResumeTab] = useState<"paste" | "upload">("paste")
  const [uploading, setUploading] = useState(false)
  const [uploadMsg, setUploadMsg] = useState<string | null>(null)
  // Phase 4 Commit 4.1.7 — ref on the hidden file input so the
  // "Upload PDF" tab can programmatically open the OS picker. The
  // native bare-text "Choose File / No file chosen" rendering was an
  // undiscoverable affordance; the tab itself is now THE button.
  const fileRef = useRef<HTMLInputElement | null>(null)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  async function uploadPdf(file: File) {
    if (file.size > 5 * 1024 * 1024) {
      setUploadMsg("File too large (max 5MB)")
      return
    }
    setUploading(true)
    setUploadMsg(null)
    try {
      const token = await getToken()
      if (!token) { setUploadMsg("Not authenticated"); return }
      const fd = new FormData()
      fd.append("file", file)
      const res = await fetch("/api/resume-upload", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      })
      const data = await res.json()
      if (res.ok && data.text) {
        setNewResume(data.text)
        setUploadMsg("Resume extracted")
      } else {
        setUploadMsg(data.error || "Extraction failed")
      }
    } catch {
      setUploadMsg("Upload failed")
    } finally {
      setUploading(false)
    }
  }

  async function createPersona() {
    if (!newName.trim()) return
    setCreating(true)
    setCreateError(null)
    try {
      const token = await getToken()
      if (!token) throw new Error("No auth token")
      const res = await fetch(`/api/coach/clients/${clientId}/personas`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name: newName.trim(), resume_text: newResume }),
      })
      if (!res.ok) {
        const j = await res.json().catch(() => null)
        throw new Error(j?.error || `Create failed (${res.status})`)
      }
      // Reset form and close
      setNewName("")
      setNewResume("")
      setUploadMsg(null)
      setResumeTab("paste")
      setAddOpen(false)
      await refreshPersonas()
    } catch (e) {
      setCreateError((e as Error).message)
    } finally {
      setCreating(false)
    }
  }

  // ── Resume edit (inline below persona) ──
  const [resumeDraft, setResumeDraft] = useState("")
  const [resumeSaving, setResumeSaving] = useState(false)
  const [resumeMsg, setResumeMsg] = useState<string | null>(null)

  function openResumeEdit(p: ClientPersonaFull) {
    setEditingResumeId(p.id)
    setResumeDraft(p.resume_text || "")
    setResumeMsg(null)
  }
  function cancelResumeEdit() {
    setEditingResumeId(null)
    setResumeDraft("")
    setResumeMsg(null)
  }
  async function saveResume(p: ClientPersonaFull) {
    if (resumeDraft === (p.resume_text || "")) {
      setResumeMsg("No changes")
      return
    }
    setResumeSaving(true)
    const ok = await patchPersona(p.id, { resume_text: resumeDraft })
    setResumeSaving(false)
    if (ok) {
      setResumeMsg("Saved")
      setTimeout(() => cancelResumeEdit(), 800)
    }
  }

  // ──────────────────────────────────────────────────────────
  // Render
  // ──────────────────────────────────────────────────────────

  return (
    <div>
      <div style={{ ...eyebrow, color: T.INK_EMPHASIS, marginBottom: 16 }}>CLIENT PROFILE & PERSONAS</div>

      {/* ── PROFILE ── */}
      <div style={{ ...card, padding: 24, marginBottom: 28 }}>
        <div style={{ height: 3, background: "linear-gradient(90deg,#51ADE5,#218C8C,#FEB06A)", margin: "-24px -24px 20px", borderRadius: "18px 18px 0 0" }} />

        {/* Read-only header */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, marginBottom: 24 }}>
          <FieldRow labelText="Name">
            <input
              type="text"
              style={input}
              value={drafts.name}
              onChange={(e) => { setDrafts((d) => ({ ...d, name: e.target.value })); if (nameError) setNameError(null) }}
            />
            {nameError && <div style={{ fontSize: TYPE.secondary, color: T.ERROR, marginTop: 4 }}>{nameError}</div>}
          </FieldRow>
          <ReadOnlyRow labelText="Email" value={profile.email} />
        </div>

        {/* Editable fields */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18 }}>
          <FieldRow labelText="Job Type">
            {(() => {
              const selected = new Set((drafts.job_type || "").split(",").map((s) => s.trim()).filter(Boolean))
              return (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {JOB_TYPE_OPTIONS.map((opt) => {
                    const active = selected.has(opt)
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => toggleJobType(opt)}
                        style={{
                          fontSize: TYPE.micro, fontWeight: 900, padding: "6px 12px", borderRadius: 8, cursor: "pointer",
                          border: active ? `1px solid ${T.WRN_BLUE}` : `1px solid ${T.BORDER_SOFT}`,
                          background: active ? "rgba(81,173,229,0.15)" : T.GLASS,
                          color: active ? T.INK_LINK : T.DIM, fontFamily: "inherit",
                        }}
                      >
                        {opt}
                      </button>
                    )
                  })}
                </div>
              )
            })()}
          </FieldRow>

          <FieldRow labelText="Timeline">
            <input
              type="text"
              style={input}
              placeholder="e.g. July 2026"
              value={drafts.timeline}
              onChange={(e) => setDrafts((d) => ({ ...d, timeline: e.target.value }))}
            />
          </FieldRow>

          <FieldRow labelText="Target Roles">
            <input
              type="text"
              style={input}
              value={drafts.target_roles}
              onChange={(e) => setDrafts((d) => ({ ...d, target_roles: e.target.value }))}
            />
          </FieldRow>

          <FieldRow labelText="Target Locations">
            <input
              type="text"
              style={input}
              value={drafts.target_locations}
              onChange={(e) => setDrafts((d) => ({ ...d, target_locations: e.target.value }))}
            />
          </FieldRow>

        </div>

        {/* Contact & education — mirrors the fields captured by the direct
            Create Client flow. Same draft-then-Save wiring as above. */}
        <div style={{ marginTop: 22, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 18 }}>
          <FieldRow labelText="Phone">
            <input
              type="text"
              style={input}
              value={drafts.phone}
              onChange={(e) => setDrafts((d) => ({ ...d, phone: e.target.value }))}
            />
          </FieldRow>

          <FieldRow labelText="LinkedIn URL">
            <input
              type="text"
              style={input}
              value={drafts.linkedin_url}
              onChange={(e) => setDrafts((d) => ({ ...d, linkedin_url: e.target.value }))}
            />
          </FieldRow>

          <FieldRow labelText="Education Status">
            <select
              style={{ ...input, ...selectDarkInk }}
              value={drafts.education_status}
              onChange={(e) => setDrafts((d) => ({ ...d, education_status: e.target.value }))}
            >
              <option value="" style={selectDarkOption}>—</option>
              <option value="in_school" style={selectDarkOption}>In school</option>
              <option value="graduated" style={selectDarkOption}>Graduated</option>
              <option value="na" style={selectDarkOption}>N/A</option>
            </select>
          </FieldRow>

          <FieldRow labelText="University">
            <input
              type="text"
              style={input}
              value={drafts.university}
              onChange={(e) => setDrafts((d) => ({ ...d, university: e.target.value }))}
            />
          </FieldRow>

          <FieldRow labelText="Grad Date">
            <input
              type="date"
              style={input}
              value={drafts.grad_date}
              onChange={(e) => setDrafts((d) => ({ ...d, grad_date: e.target.value }))}
            />
          </FieldRow>
        </div>

        {/* Coaching notes (full width each) */}
        <div style={{ marginTop: 22, display: "flex", flexDirection: "column", gap: 18 }}>
          <FieldRow labelText="Coaching note — roles / locations / companies to avoid">
            <textarea
              style={{ ...textarea, minHeight: 70 }}
              placeholder="What should this client steer clear of?"
              value={drafts.coach_notes_avoid}
              onChange={(e) => setDrafts((d) => ({ ...d, coach_notes_avoid: e.target.value }))}
            />
          </FieldRow>

          <FieldRow labelText="Coaching note — what does this client do well?">
            <textarea
              style={{ ...textarea, minHeight: 70 }}
              placeholder="Client strengths to lead with"
              value={drafts.coach_notes_strengths}
              onChange={(e) => setDrafts((d) => ({ ...d, coach_notes_strengths: e.target.value }))}
            />
          </FieldRow>

          <FieldRow labelText="Coaching note — gaps or challenges to address">
            <textarea
              style={{ ...textarea, minHeight: 70 }}
              placeholder="What needs work?"
              value={drafts.coach_notes_concerns}
              onChange={(e) => setDrafts((d) => ({ ...d, coach_notes_concerns: e.target.value }))}
            />
          </FieldRow>
        </div>

        {/* Block-level Save — explicit draft-then-Save (Option B). Disabled when
            clean; "Unsaved changes" shows while dirty; drafts are preserved on
            error so the coach can retry. */}
        <div style={{ marginTop: 22, display: "flex", alignItems: "center", gap: 12 }}>
          <button
            type="button"
            onClick={saveProfile}
            disabled={!isDirty || profileSaveState === "saving"}
            style={{ ...btnPrimary, fontSize: TYPE.secondary, padding: "9px 20px", opacity: (!isDirty || profileSaveState === "saving") ? 0.5 : 1 }}
          >
            {profileSaveState === "saving" ? "Saving…" : isDirty ? "Save changes" : "Saved"}
          </button>
          {profileSaveState === "error" && (
            <span style={{ fontSize: TYPE.secondary, color: T.ERROR }}>Couldn&apos;t save — try again</span>
          )}
          {profileSaveState !== "error" && isDirty && (
            <span style={{ fontSize: TYPE.secondary, color: T.INK_EMPHASIS }}>Unsaved changes</span>
          )}
        </div>
      </div>

      {/* ── PERSONAS ── */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <div style={{ ...eyebrow, color: T.INK_LINK }}>
          PERSONAS{" "}
          <span style={{ color: T.DIM, fontWeight: 700 }}>
            ({sortedPersonas.active.length} active{sortedPersonas.archived.length > 0 ? `, ${sortedPersonas.archived.length} archived` : ""})
          </span>
        </div>
        {!addOpen && (
          <button
            onClick={() => { setAddOpen(true); setCreateError(null) }}
            style={{ ...btnSecondary, fontSize: TYPE.secondary, padding: "8px 14px", borderRadius: 10, color: T.INK_EMPHASIS, borderColor: "rgba(254,176,106,0.3)" }}
          >
            + Add Persona
          </button>
        )}
      </div>

      {/* Add persona form */}
      {addOpen && (
        <div style={{ ...card, padding: 24, marginBottom: 16 }}>
          <div style={{ ...eyebrow, color: T.INK_EMPHASIS, fontSize: TYPE.micro, marginBottom: 14 }}>NEW PERSONA</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <FieldRow labelText="Persona Name">
              <input
                type="text"
                style={input}
                placeholder="e.g. Sales-flavored, Marketing-flavored"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </FieldRow>

            <div>
              <span style={{ ...label, color: T.INK_LINK, display: "block", marginBottom: 8 }}>RESUME</span>
              <div style={{
                display: "inline-flex", border: `1px solid ${T.BORDER_SOFT}`,
                borderRadius: 8, overflow: "hidden", marginBottom: 12,
              }}>
                {(["paste", "upload"] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => {
                      setResumeTab(t)
                      // Auto-open OS file picker when the coach activates
                      // the Upload PDF tab. Fires on every click — including
                      // when the tab is already active, which is the
                      // recovery path after the coach cancels the OS dialog.
                      // requestAnimationFrame waits for the resumeTab state
                      // flip to render so the (now display:none) input is
                      // in the DOM before .click() runs.
                      if (t === "upload" && !uploading) {
                        requestAnimationFrame(() => fileRef.current?.click())
                      }
                    }}
                    style={{
                      padding: "7px 16px", fontSize: TYPE.secondary, border: "none", cursor: "pointer",
                      background: resumeTab === t ? "rgba(254,176,106,0.10)" : T.GLASS,
                      color: resumeTab === t ? T.INK_EMPHASIS : T.MUTED,
                      fontWeight: 900, letterSpacing: 0.5,
                    }}
                  >
                    {t === "paste" ? "Paste Text" : "Upload PDF"}
                  </button>
                ))}
              </div>

              {resumeTab === "paste" && (
                <textarea
                  style={{ ...textarea, minHeight: 180 }}
                  placeholder="Paste the resume text here..."
                  value={newResume}
                  onChange={(e) => setNewResume(e.target.value)}
                />
              )}

              {resumeTab === "upload" && (
                <div>
                  {/* Hidden native input. The "Upload PDF" tab above is
                      the visible affordance; clicking it programmatically
                      triggers .click() on this input via fileRef. Cancel
                      from the OS dialog is browser-native; coach re-opens
                      the picker by re-clicking the tab. */}
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".pdf,.docx,.doc,.txt"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) uploadPdf(f)
                    }}
                    disabled={uploading}
                    style={{ display: "none" }}
                  />
                  {uploading && (
                    <p style={{ fontSize: TYPE.micro, color: T.DIM, marginTop: 6, display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <SavingSpinner size={10} />
                      Extracting...
                    </p>
                  )}
                  {uploadMsg && <p style={{ fontSize: TYPE.micro, color: uploadMsg === "Resume extracted" ? T.SUCCESS : T.ERROR, marginTop: 6 }}>{uploadMsg}</p>}
                  {newResume && (
                    <p style={{ fontSize: TYPE.micro, color: T.DIM, marginTop: 6 }}>{newResume.length.toLocaleString()} characters extracted</p>
                  )}
                </div>
              )}
            </div>

            {createError && (
              <p style={{ fontSize: TYPE.secondary, color: T.ERROR }}>{createError}</p>
            )}

            <div style={{ display: "flex", gap: 10 }}>
              <button
                onClick={createPersona}
                disabled={creating || !newName.trim()}
                style={{ ...btnPrimary, fontSize: TYPE.secondary, padding: "8px 18px", opacity: creating || !newName.trim() ? 0.5 : 1 }}
              >
                {creating ? "Creating…" : "Create Persona"}
              </button>
              <button
                onClick={() => {
                  setAddOpen(false)
                  setNewName("")
                  setNewResume("")
                  setUploadMsg(null)
                  setCreateError(null)
                  setResumeTab("paste")
                }}
                style={{ ...btnSecondary, fontSize: TYPE.secondary, padding: "8px 14px" }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active personas */}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {sortedPersonas.active.length === 0 && !addOpen && (
          <p style={{ color: T.MUTED, fontSize: TYPE.secondary }}>No personas yet. Click + Add Persona to create one.</p>
        )}
        {sortedPersonas.active.map((p) => (
          <PersonaCard
            key={p.id}
            p={p}
            saveState={personaSaveStates[p.id] ?? "idle"}
            isEditingResume={editingResumeId === p.id}
            resumeDraft={resumeDraft}
            resumeSaving={resumeSaving}
            resumeMsg={resumeMsg}
            onRename={(name) => patchPersona(p.id, { name })}
            onSetPrimary={() => patchPersona(p.id, { is_default: true })}
            onArchive={() => patchPersona(p.id, { archive: true })}
            onOpenResumeEdit={() => openResumeEdit(p)}
            onResumeDraftChange={setResumeDraft}
            onResumeSave={() => saveResume(p)}
            onResumeCancel={cancelResumeEdit}
          />
        ))}
      </div>

      {/* Archived */}
      {sortedPersonas.archived.length > 0 && (
        <div style={{ marginTop: 24 }}>
          {sortedPersonas.archived.length >= 3 ? (
            <button
              onClick={() => setShowArchived((s) => !s)}
              style={{ background: "none", border: "none", color: T.DIM, fontSize: TYPE.secondary, fontWeight: 900, cursor: "pointer", padding: 0, marginBottom: 10 }}
            >
              {showArchived ? "▼" : "▶"} Show archived ({sortedPersonas.archived.length})
            </button>
          ) : (
            <div style={{ ...eyebrow, color: T.DIM, marginBottom: 10 }}>ARCHIVED</div>
          )}

          {(sortedPersonas.archived.length < 3 || showArchived) && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12, opacity: 0.55 }}>
              {sortedPersonas.archived.map((p) => (
                <ArchivedPersonaCard
                  key={p.id}
                  p={p}
                  saveState={personaSaveStates[p.id] ?? "idle"}
                  onRestore={() => patchPersona(p.id, { restore: true })}
                />
              ))}
            </div>
          )}
        </div>
      )}

      <BaseCoverLetterCard clientId={clientId} getToken={getToken} />
    </div>
  )
}

// ──────────────────────────────────────────────────────────────
// Base cover letter (coach only)
//   GET/PUT/DELETE /api/coach/clients/[clientId]/base-cover-letter
//   Uploads go through POST /api/resume-upload (text only, stores nothing).
// Cover letters for this client are then adapted from this letter.
// ──────────────────────────────────────────────────────────────

type BaseLetter = {
  letter_text: string
  written_for: string | null
  source: "paste" | "docx" | "pdf" | "txt"
  source_filename: string | null
  updated_at: string
}

function BaseCoverLetterCard({ clientId, getToken }: { clientId: string; getToken: () => Promise<string | null> }) {
  const [base, setBase] = useState<BaseLetter | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [draft, setDraft] = useState("")
  const [writtenFor, setWrittenFor] = useState("")
  const [source, setSource] = useState<BaseLetter["source"]>("paste")
  const [filename, setFilename] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const url = `/api/coach/clients/${clientId}/base-cover-letter`

  async function call(method: "GET" | "PUT" | "DELETE", body?: unknown) {
    const token = await getToken()
    if (!token) throw new Error("Not authenticated")
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    const j = await res.json().catch(() => ({}))
    if (!res.ok || !j.ok) throw new Error(j.error || `Request failed (${res.status})`)
    return j.baseLetter as BaseLetter | null
  }

  useEffect(() => {
    let live = true
    call("GET")
      .then((b) => { if (live) setBase(b) })
      .catch((e) => { if (live) setMsg(e.message) })
      .finally(() => { if (live) setLoaded(true) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientId])

  function startEdit() {
    setDraft(base?.letter_text ?? "")
    setWrittenFor(base?.written_for ?? "")
    setSource("paste")
    setFilename(null)
    setMsg(null)
    setEditing(true)
  }

  async function upload(file: File) {
    if (file.size > 5 * 1024 * 1024) { setMsg("File too large (max 5MB)"); return }
    const ext = (file.name.split(".").pop() || "").toLowerCase()
    setBusy(true)
    setMsg(null)
    try {
      const token = await getToken()
      if (!token) { setMsg("Not authenticated"); return }
      const fd = new FormData()
      fd.append("file", file)
      const res = await fetch("/api/resume-upload", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd })
      const data = await res.json()
      if (res.ok && data.text) {
        setDraft(data.text)
        setSource(ext === "pdf" ? "pdf" : ext === "txt" ? "txt" : "docx")
        setFilename(file.name)
        setMsg("Letter extracted. Check the text, then save.")
      } else {
        setMsg(String(data.error || "Extraction failed").replace(/resume/gi, "letter"))
      }
    } catch {
      setMsg("Upload failed")
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (!draft.trim()) { setMsg("Paste or upload a letter first."); return }
    setBusy(true)
    setMsg(null)
    try {
      setBase(await call("PUT", { letter_text: draft, written_for: writtenFor, source, source_filename: filename }))
      setEditing(false)
    } catch (e: any) {
      setMsg(e.message)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    setBusy(true)
    setMsg(null)
    try {
      await call("DELETE")
      setBase(null)
      setConfirmRemove(false)
    } catch (e: any) {
      setMsg(e.message)
    } finally {
      setBusy(false)
    }
  }

  const small = { ...btnSecondary, fontSize: TYPE.secondary, padding: "7px 14px", borderRadius: 10 }

  return (
    <div style={{ marginTop: 28 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
        <div style={{ ...eyebrow, color: T.INK_LINK }}>BASE COVER LETTER</div>
        {loaded && !editing && !base && (
          <button onClick={startEdit} style={{ ...small, color: T.INK_EMPHASIS, borderColor: "rgba(254,176,106,0.3)" }}>
            + Add base letter
          </button>
        )}
      </div>

      <div style={{ ...card, padding: 20 }}>
        <div style={{ fontSize: TYPE.secondary, color: T.MUTED, marginBottom: 12 }}>
          Cover letters for this client are adapted from this letter: same voice, story and close, rewritten for each new job.
        </div>

        {!loaded && <div style={{ fontSize: TYPE.secondary, color: T.DIM }}>Loading…</div>}

        {loaded && !editing && !base && (
          <div style={{ fontSize: TYPE.secondary, color: T.DIM }}>No base letter. Cover letters are written from scratch.</div>
        )}

        {loaded && !editing && base && (
          <div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", fontSize: TYPE.secondary, color: T.MUTED, marginBottom: 10 }}>
              <span><span style={{ color: T.DIM }}>Written for:</span> {base.written_for || "not given"}</span>
              <span><span style={{ color: T.DIM }}>Source:</span> {base.source_filename || base.source}</span>
              <span><span style={{ color: T.DIM }}>Updated:</span> {new Date(base.updated_at).toLocaleDateString()}</span>
            </div>
            <div
              style={{
                fontSize: TYPE.secondary, color: T.TEXT, lineHeight: "20px", whiteSpace: "pre-wrap",
                maxHeight: expanded ? "none" : 120, overflow: "hidden",
              }}
            >
              {base.letter_text}
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
              <button onClick={() => setExpanded((x) => !x)} style={small}>{expanded ? "Collapse" : "View full letter"}</button>
              <button onClick={startEdit} style={small}>Replace</button>
              {!confirmRemove ? (
                <button onClick={() => setConfirmRemove(true)} style={{ ...small, color: T.ERROR }}>Remove</button>
              ) : (
                <>
                  <span style={{ fontSize: TYPE.secondary, color: T.ERROR }}>Remove the base letter?</span>
                  <button onClick={remove} disabled={busy} style={{ ...small, color: T.ERROR }}>Yes, remove</button>
                  <button onClick={() => setConfirmRemove(false)} style={small}>Keep it</button>
                </>
              )}
            </div>
          </div>
        )}

        {editing && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <FieldRow labelText="Written for (company, optional)">
              <input
                type="text"
                style={input}
                placeholder="The company this letter was first written for"
                value={writtenFor}
                onChange={(e) => setWrittenFor(e.target.value)}
              />
            </FieldRow>
            <FieldRow labelText="Letter">
              <textarea
                style={{ ...textarea, minHeight: 220 }}
                placeholder="Paste the client's cover letter here, or upload a file."
                value={draft}
                onChange={(e) => { setDraft(e.target.value); if (source !== "paste" && !filename) setSource("paste") }}
              />
            </FieldRow>
            <input
              ref={fileRef}
              type="file"
              accept=".pdf,.docx,.txt"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void upload(f)
                e.target.value = ""
              }}
            />
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <button onClick={save} disabled={busy} style={{ ...btnPrimary, fontSize: TYPE.secondary, padding: "8px 16px", borderRadius: 10 }}>
                {busy ? "Working…" : "Save base letter"}
              </button>
              <button onClick={() => fileRef.current?.click()} disabled={busy} style={small}>Upload .docx, .pdf or .txt</button>
              <button onClick={() => { setEditing(false); setMsg(null) }} disabled={busy} style={small}>Cancel</button>
              {filename && <span style={{ fontSize: TYPE.secondary, color: T.DIM }}>{filename}</span>}
            </div>
          </div>
        )}

        {msg && <div style={{ fontSize: TYPE.secondary, color: msg.startsWith("Letter extracted") ? T.SUCCESS : T.ERROR, marginTop: 10 }}>{msg}</div>}
      </div>
    </div>
  )
}

// ──────────────────────────────────────────────────────────────
// Active persona card
// ──────────────────────────────────────────────────────────────

function PersonaCard(props: {
  p: ClientPersonaFull
  saveState: SaveState
  isEditingResume: boolean
  resumeDraft: string
  resumeSaving: boolean
  resumeMsg: string | null
  onRename: (name: string) => Promise<boolean>
  onSetPrimary: () => Promise<boolean>
  onArchive: () => Promise<boolean>
  onOpenResumeEdit: () => void
  onResumeDraftChange: (s: string) => void
  onResumeSave: () => Promise<void>
  onResumeCancel: () => void
}) {
  const { p, saveState, isEditingResume, resumeDraft, resumeSaving, resumeMsg } = props
  const [draftName, setDraftName] = useState(p.name)
  useEffect(() => setDraftName(p.name), [p.name])

  return (
    <div style={{ ...card, padding: 20 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <input
          type="text"
          style={{ ...input, height: 32, fontSize: TYPE.body, fontWeight: 900, padding: "4px 10px", flex: "0 1 320px" } as React.CSSProperties}
          value={draftName}
          onChange={(e) => setDraftName(e.target.value)}
          onBlur={() => {
            const trimmed = draftName.trim()
            if (trimmed && trimmed !== p.name) props.onRename(trimmed)
            else if (!trimmed) setDraftName(p.name)
          }}
        />
        {p.is_default && (
          <span style={{
            fontSize: TYPE.micro, fontWeight: 900, letterSpacing: 1.5, textTransform: "uppercase",
            color: T.INK_EMPHASIS, background: "rgba(254,176,106,0.12)", padding: "3px 8px", borderRadius: 6,
          }}>
            Primary
          </span>
        )}
        <SaveIndicator state={saveState} />
        <span style={{ fontSize: TYPE.micro, color: T.DIM, marginLeft: "auto" }}>v{p.persona_version}</span>
      </div>

      <p style={{ fontSize: TYPE.secondary, color: T.MUTED, marginTop: 10, lineHeight: "18px", whiteSpace: "pre-wrap" }}>
        {p.resume_text
          ? (p.resume_text.length > 200 ? p.resume_text.slice(0, 200) + "…" : p.resume_text)
          : <span style={{ color: T.DIM, fontStyle: "italic" }}>No resume text yet</span>}
      </p>

      {!isEditingResume && (
        <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
          <button
            onClick={props.onOpenResumeEdit}
            style={{ ...btnSecondary, fontSize: TYPE.micro, padding: "6px 12px", borderRadius: 8, color: T.INK_LINK, borderColor: "rgba(81,173,229,0.3)" }}
          >
            Edit Resume
          </button>
          {!p.is_default && (
            <button
              onClick={() => props.onSetPrimary()}
              style={{ ...btnSecondary, fontSize: TYPE.micro, padding: "6px 12px", borderRadius: 8 }}
            >
              Set as Primary
            </button>
          )}
          <button
            onClick={() => props.onArchive()}
            style={{ ...btnSecondary, fontSize: TYPE.micro, padding: "6px 12px", borderRadius: 8, color: T.DIM }}
          >
            Archive
          </button>
        </div>
      )}

      {isEditingResume && (
        <div style={{ marginTop: 14, paddingTop: 14, borderTop: `1px solid ${T.BORDER_SOFT}` }}>
          <div style={{ display: "flex", alignItems: "center", marginBottom: 6 }}>
            <span style={{ ...label, color: T.INK_LINK }}>RESUME BODY</span>
            {resumeMsg && (
              <span style={{ fontSize: TYPE.micro, color: resumeMsg === "Saved" ? T.SUCCESS : T.DIM, marginLeft: 8 }}>
                {resumeMsg}
              </span>
            )}
          </div>
          <textarea
            style={{ ...textarea, minHeight: 240 }}
            value={resumeDraft}
            onChange={(e) => props.onResumeDraftChange(e.target.value)}
          />
          <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
            <button
              onClick={props.onResumeSave}
              disabled={resumeSaving}
              style={{ ...btnPrimary, fontSize: TYPE.secondary, padding: "8px 18px", opacity: resumeSaving ? 0.5 : 1, display: "inline-flex", alignItems: "center", gap: 6 }}
            >
              {resumeSaving && <SavingSpinner />}
              {resumeSaving ? "Saving…" : "Save Resume"}
            </button>
            <button
              onClick={props.onResumeCancel}
              disabled={resumeSaving}
              style={{ ...btnSecondary, fontSize: TYPE.secondary, padding: "8px 14px", opacity: resumeSaving ? 0.5 : 1 }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ──────────────────────────────────────────────────────────────
// Archived persona card
// ──────────────────────────────────────────────────────────────

function ArchivedPersonaCard({
  p, saveState, onRestore,
}: {
  p: ClientPersonaFull
  saveState: SaveState
  onRestore: () => Promise<boolean>
}) {
  return (
    <div style={{ ...card, padding: 18 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: TYPE.body, fontWeight: 900, color: T.MUTED }}>{p.name}</span>
        <span style={{
          fontSize: TYPE.micro, fontWeight: 900, letterSpacing: 1.5, textTransform: "uppercase",
          color: T.DIM, background: T.GLASS, padding: "3px 8px", borderRadius: 6,
        }}>
          Archived
        </span>
        <SaveIndicator state={saveState} />
        <button
          onClick={() => onRestore()}
          style={{ ...btnSecondary, fontSize: TYPE.micro, padding: "5px 10px", borderRadius: 8, marginLeft: "auto", color: T.INK_LINK, borderColor: "rgba(81,173,229,0.3)" }}
        >
          Restore
        </button>
      </div>
      {p.resume_text && (
        <p style={{ fontSize: TYPE.micro, color: T.DIM, marginTop: 8, fontStyle: "italic" }}>
          {p.resume_text.length > 120 ? p.resume_text.slice(0, 120) + "…" : p.resume_text}
        </p>
      )}
    </div>
  )
}
