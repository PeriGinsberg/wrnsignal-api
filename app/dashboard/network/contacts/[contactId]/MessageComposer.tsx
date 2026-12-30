"use client"

// WRITE THE MESSAGE. This is what stands where SendPanel did, and it is a
// different thing: SendPanel rendered a template from a library and asked you
// to copy it. This asks you to write, and then keeps what you wrote.
//
// A message is a row in network_actions with a body. Draft and sent are the
// same row; sending flips status and stamps the date. There is no revision
// history, so editing a draft overwrites it, and a sent message is immutable
// because it records something that happened in somebody else's inbox.
//
// SIGNAL SENDS NOTHING. "I sent this" is the user saying they sent it, in
// their own mail client or on LinkedIn. The button says so and so does the
// line under it.
//
// PREFILLED FROM THE CLIENT'S MESSAGE LIBRARY when the board has one (the
// client networking workbook's Messages tab). A fresh draft opens on the step
// that is due, on the contact's preferred channel, with that message already
// merged: [First Name], [Company], [Something in Common], [original subject].
// Prompts like [Role title] stay bracketed for the writer. Changing Kind or
// Channel swaps the text only while it is untouched; once someone has edited
// it, it is theirs. See docs/network-tracker/client-workbook-import.md.

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { LIGHT as S, action as actionStyle } from "../../../../../lib/theme/surfaces"
import { authFetch, subjectId } from "../../authFetch"
import { ACTION_TYPE_OPTIONS } from "../../vocab"
import { isNetworkingOnly, statusText } from "../../../../_lib/applicationStatuses"
import { NotAppliedFlag } from "../../../NotAppliedFlag"
import {
  defaultKindFor, prefillFrom, resolveLibraryMessage,
  type LibraryMessage, type MatchedOn, type Prefill, type ResolvedMessage, type SegmentDefault,
} from "../../../../../lib/network-tracker/message-library"

export type Message = {
  id: string
  type: string
  action_date: string
  body: string | null
  channel: string | null
  subject: string | null
  status: string | null
  application_id: string | null
}

type AppOption = { id: string; job_title: string | null; company_name: string | null; application_status: string | null }

/** What the composer needs to pick and fill a library message for this contact. */
export type LibraryContext = {
  messageSet: string | null
  segment: string | null
  inCommon: string | null
  preferredChannel: string | null
  nextDueReason: string | null
  /** Subject of the contact's sent email Touch 1, for [original subject]. */
  originalSubject: string | null
}

type Seed = (Prefill & { hit: ResolvedMessage }) | null

const MATCHED_ON: Record<MatchedOn, string> = {
  message_set: "their message set",
  segment_default: "their segment's default",
  all: "the fallback set",
}

const CHANNELS = [
  { key: "email", label: "Email" },
  { key: "linkedin", label: "LinkedIn" },
] as const

export function MessageComposer({
  contactId, companyId, companyName, firstName, draft, onSaved, library: ctx = null,
}: {
  contactId: string
  /** The contact's company, or null. Drives the application dropdown entirely. */
  companyId: string | null
  companyName: string | null
  firstName: string
  /** The existing draft, if this contact has one. Editing overwrites it. */
  draft: Message | null
  onSaved: () => void
  /** The contact's library fields. Omitted, nothing is prefilled. */
  library?: LibraryContext | null
}) {
  const kind0 = defaultKindFor(ctx?.nextDueReason)
  const channel0 = ctx?.preferredChannel === "linkedin" ? "linkedin" : "email"
  const [body, setBody] = useState(draft?.body ?? "")
  const [channel, setChannel] = useState(draft?.channel ?? channel0)
  const [subject, setSubject] = useState(draft?.subject ?? "")
  const [type, setType] = useState(draft?.type ?? kind0)
  const [applicationId, setApplicationId] = useState(draft?.application_id ?? "")
  const [apps, setApps] = useState<AppOption[] | null>(null)
  const [busy, setBusy] = useState<"" | "draft" | "sent" | "discard">("")
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // The board's library. Fetched once per contact; most boards have none, and
  // an empty or failed fetch just means nothing is prefilled.
  const [lib, setLib] = useState<{ segments: SegmentDefault[]; library: LibraryMessage[] } | null>(null)
  useEffect(() => {
    if (!ctx) return
    let alive = true
    authFetch(`/api/network/contacts/${contactId}/library`)
      .then((r) => r.json())
      .then((j) => { if (alive && j?.ok) setLib({ segments: j.segments ?? [], library: j.library ?? [] }) })
      .catch(() => {})
    return () => { alive = false }
  }, [contactId, !!ctx])

  const fromLibrary = useCallback((kind: string, ch: string): Seed => {
    if (!ctx || !lib?.library.length) return null
    const hit = resolveLibraryMessage({
      library: lib.library, segments: lib.segments,
      contact: { message_set: ctx.messageSet, segment: ctx.segment },
      channel: ch, kind,
    })
    if (!hit) return null
    return {
      hit,
      ...prefillFrom(hit.message, {
        first_name: firstName, company_name: companyName,
        in_common: ctx.inCommon, original_subject: ctx.originalSubject,
      }),
    }
    // Primitives, not ctx: the page passes a fresh object every render, and
    // depending on it would re-run the seed effect below on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!ctx, ctx?.messageSet, ctx?.segment, ctx?.inCommon, ctx?.originalSubject, lib, firstName, companyName])

  // The text as last prefilled. Body and subject still equal to it (or empty)
  // means nobody has written anything, so the library may replace it.
  const seeded = useRef({ subject: "", body: "" })
  const [seed, setSeed] = useState<Seed>(null)
  const untouched = (b: string, s: string) =>
    (b === seeded.current.body || !b.trim()) && (s === seeded.current.subject || !s.trim())
  const applySeed = (r: Seed) => {
    setBody(r?.body ?? "")
    setSubject(r?.subject ?? "")
    seeded.current = { subject: r?.subject ?? "", body: r?.body ?? "" }
    setSeed(r)
  }

  // Re-seed when a different draft arrives; the record refetches after a save.
  // With no draft: open on the due step, from the library, unless the writer
  // has already started (the library can land after they begin typing).
  const lastDraftId = useRef(draft?.id)
  useEffect(() => {
    const draftChanged = lastDraftId.current !== draft?.id
    lastDraftId.current = draft?.id
    if (draft) {
      setBody(draft.body ?? "")
      setChannel(draft.channel ?? "email")
      setSubject(draft.subject ?? "")
      setType(draft.type ?? "touch_1")
      setApplicationId(draft.application_id ?? "")
      setSeed(null)
      return
    }
    if (!draftChanged && !untouched(body, subject)) return
    setType(kind0)
    setChannel(channel0)
    setApplicationId("")
    applySeed(fromLibrary(kind0, channel0))
    // body/subject are read, not watched: typing must not re-run this.
  }, [draft?.id, fromLibrary, kind0, channel0])

  const pickKind = (k: string) => {
    setType(k)
    if (!draft && untouched(body, subject)) applySeed(fromLibrary(k, channel))
  }
  const pickChannel = (ch: string) => {
    setChannel(ch)
    if (!draft && untouched(body, subject)) applySeed(fromLibrary(type, ch))
  }

  // THE APPLICATION DROPDOWN, and the honest thing about it.
  //
  // Populated ONLY from applications already linked to this contact's company.
  // signal_applications.company_id is set by exactly one thing: the user
  // confirming a link, on the tracker or from JobFit's Networking prompt. On
  // production almost no rows have it, so this list is usually empty, and the
  // note under it says why rather than implying there is nothing to apply to.
  //
  // NEVER MATCHED BY NAME. 20260805_application_company_link.sql forbids it in
  // as many words, and is right to: two boards can hold "Globex" and "Globex
  // Corporation" and nothing here gets to guess they are one employer.
  useEffect(() => {
    if (!companyId) { setApps([]); return }
    let alive = true
    authFetch(`/api/applications?company_id=${encodeURIComponent(companyId)}`)
      .then((r) => r.json())
      .then((j) => { if (alive) setApps(Array.isArray(j?.applications) ? j.applications : []) })
      .catch(() => { if (alive) setApps([]) })
    return () => { alive = false }
  }, [companyId])

  const canSave = body.trim().length > 0 && !busy

  const save = useCallback(async (status: "draft" | "sent") => {
    setBusy(status)
    setError(null)
    try {
      const payload: Record<string, unknown> = {
        body, channel, type, status,
        subject: channel === "email" ? subject : "",
        application_id: applicationId || null,
      }
      const res = await authFetch(`/api/network/contacts/${contactId}/messages`, {
        method: draft ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(draft ? { ...payload, id: draft.id } : payload),
      })
      const j = await res.json()
      if (!res.ok || j?.ok === false) throw new Error(j?.error || `HTTP ${res.status}`)
      if (status === "sent") { setBody(""); setSubject("") }
      onSaved()
    } catch (e: any) {
      setError(e?.message || String(e))
    } finally {
      setBusy("")
    }
  }, [body, channel, subject, type, applicationId, draft, contactId, onSaved])

  const discard = useCallback(async () => {
    if (!draft) return
    setBusy("discard")
    setError(null)
    try {
      const res = await authFetch(`/api/network/contacts/${contactId}/messages`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: draft.id }),
      })
      const j = await res.json()
      if (!res.ok || j?.ok === false) throw new Error(j?.error || `HTTP ${res.status}`)
      onSaved()
    } catch (e: any) {
      setError(e?.message || String(e))
    } finally {
      setBusy("")
    }
  }, [draft, contactId, onSaved])

  // COPY, because SIGNAL does not send. The whole point of writing here is to
  // paste it somewhere else, and re-selecting a textarea by hand is the step
  // that makes people give up on the composer and go write in Gmail instead.
  //
  // SUBJECT AND BODY TOGETHER on email: they are one message, and two copies
  // means two trips. Prefixed so the pasted block still reads correctly if it
  // lands somewhere with no subject field. LinkedIn has no subject, so it
  // copies the body alone rather than a stray label.
  const copyText = useMemo(
    () => (channel === "email" && subject.trim()
      ? "Subject: " + subject.trim() + "\n\n" + body
      : body),
    [channel, subject, body],
  )

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(copyText)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // Denied, or an insecure origin. The text is on screen and selectable,
      // so say what to do rather than failing silently.
      setError("Could not reach the clipboard. Select the text and copy it.")
    }
  }, [copyText])

  const notApplied = (apps ?? []).filter((a) => isNetworkingOnly(a.application_status))

  const appNote = useMemo(() => {
    if (!companyId) return `${firstName} has no company on your board, so there is no application to link.`
    if (apps === null) return "Looking for applications…"
    if (apps.length === 0)
      return `Nothing linked to ${companyName || "this company"} yet. Applications link from the job tracker, and only when you confirm it.`
    return null
  }, [companyId, apps, companyName, firstName])

  return (
    <section style={wrap} data-testid="message-composer">
      <div style={eyebrow}>{draft ? "Your draft" : `Write to ${firstName}`}</div>

      {/* AT THE TOP, because it sets the expectation before you write rather
          than correcting it after. It replaces the same point made at the
          bottom of the block: saying it twice on one card is what made the rest
          of this page feel repetitive. */}
      <p style={disclaimer} data-testid="composer-disclaimer">
        {/* "your email" is wrong for a coach drafting on a client's board, and
            wrong in a way that matters: SIGNAL sends nothing, so who does the
            sending is the entire instruction. */}
        {subjectId()
          ? "Workshop the message here, then hand it to your client to send from their own account."
          : "Workshop your message here, then cut and paste it into your email."}
      </p>

      <div style={row}>
        <label style={lbl}>
          Channel
          <select value={channel} onChange={(e) => pickChannel(e.target.value)} style={sel} data-testid="composer-channel">
            {CHANNELS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
        <label style={lbl}>
          Kind
          <select value={type} onChange={(e) => pickKind(e.target.value)} style={sel} data-testid="composer-type">
            {ACTION_TYPE_OPTIONS.map((t) => (
              <option key={t.key} value={t.key}>{t.label}</option>
            ))}
          </select>
        </label>
      </div>

      {seed && (
        <div style={libraryNote} data-testid="composer-library">
          <div>
            From the <strong>{seed.hit.set}</strong> messages ({MATCHED_ON[seed.hit.matchedOn]})
            {seed.hit.message.when_label ? ` · ${seed.hit.message.when_label}` : ""}
          </div>
          {seed.hit.message.how_to_use && <div>{seed.hit.message.how_to_use}</div>}
          {seed.toFill.length > 0 && (
            <div data-testid="composer-to-fill">Fill in before sending: {seed.toFill.map((t) => `[${t}]`).join(", ")}</div>
          )}
          {seed.unresolved.length > 0 && (
            <div style={{ color: S.meaning.error.ink }} data-testid="composer-unresolved">
              Nothing on this contact for {seed.unresolved.map((t) => `[${t}]`).join(", ")}, shown as _____.
            </div>
          )}
        </div>
      )}

      {/* Email only. A LinkedIn message has no subject line, and a disabled one
          would be a field that exists to be ignored. */}
      {channel === "email" && (
        <input
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="Subject (optional)"
          style={input}
          data-testid="composer-subject"
        />
      )}

      {notApplied.length > 0 && (
        <div style={{ ...note, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }} data-testid="composer-not-applied">
          <NotAppliedFlag />
          <span>
            Networking only for {notApplied.map((a) => a.job_title || "a job").join(", ")}
            {companyName ? ` at ${companyName}` : ""}. The message shouldn&apos;t say there&apos;s an application.
          </span>
        </div>
      )}

      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={`What do you want to say to ${firstName}?`}
        rows={7}
        style={textarea}
        data-testid="composer-body"
      />

      <label style={lbl}>
        About an application (optional)
        <select
          value={applicationId}
          onChange={(e) => setApplicationId(e.target.value)}
          style={sel}
          disabled={!apps || apps.length === 0}
          data-testid="composer-application"
        >
          <option value="">Not about a specific job</option>
          {(apps ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {[a.job_title, a.application_status && statusText(a.application_status)].filter(Boolean).join(" · ")}
            </option>
          ))}
        </select>
      </label>
      {appNote && <p style={note} data-testid="composer-application-note">{appNote}</p>}

      {error && <p style={{ ...note, color: S.meaning.error.ink, fontWeight: 700 }}>{error}</p>}

      <div style={actions}>
        <button
          type="button"
          onClick={() => save("sent")}
          disabled={!canSave}
          style={{ ...actionStyle(S, "primary"), ...btn, opacity: canSave ? 1 : 0.5 }}
          data-testid="composer-send"
        >
          {busy === "sent" ? "Saving…" : "I sent this"}
        </button>
        <button
          type="button"
          onClick={copy}
          disabled={!body.trim()}
          style={{ ...quiet, opacity: body.trim() ? 1 : 0.5 }}
          data-testid="composer-copy"
        >
          {copied ? "Copied" : channel === "email" && subject.trim() ? "Copy subject and message" : "Copy message"}
        </button>
        <button
          type="button"
          onClick={() => save("draft")}
          disabled={!canSave}
          style={{ ...quiet, opacity: canSave ? 1 : 0.5 }}
          data-testid="composer-draft"
        >
          {busy === "draft" ? "Saving…" : draft ? "Save draft" : "Save as draft"}
        </button>
        {draft && (
          <button type="button" onClick={discard} disabled={!!busy} style={quiet} data-testid="composer-discard">
            {busy === "discard" ? "Discarding…" : "Discard"}
          </button>
        )}
      </div>

    </section>
  )
}

const wrap: React.CSSProperties = {
  marginTop: 20, borderRadius: 18, padding: "22px 24px",
  background: S.card, border: `1px solid ${S.borderSoft}`, boxShadow: S.shadow.card,
  display: "flex", flexDirection: "column", gap: 12,
}
const eyebrow: React.CSSProperties = {
  fontSize: 12, fontWeight: 800, letterSpacing: 1.4, textTransform: "uppercase",
  color: S.text.muted,
}
const row: React.CSSProperties = { display: "flex", gap: 12, flexWrap: "wrap" }
const lbl: React.CSSProperties = {
  display: "flex", flexDirection: "column", gap: 5, fontSize: 12.5,
  fontWeight: 700, color: S.text.secondary, flex: "1 1 180px",
}
const sel: React.CSSProperties = {
  padding: "9px 11px", borderRadius: 10, border: `1px solid ${S.border}`,
  background: S.card, color: S.text.primary, fontSize: 14, fontFamily: "inherit",
}
const input: React.CSSProperties = { ...sel, width: "100%", boxSizing: "border-box" }
const textarea: React.CSSProperties = {
  ...sel, width: "100%", boxSizing: "border-box", resize: "vertical", lineHeight: "21px",
}
const actions: React.CSSProperties = { display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }
const btn: React.CSSProperties = {
  borderRadius: 10, padding: "11px 18px", fontSize: 14.5, fontFamily: "inherit",
}
const quiet: React.CSSProperties = {
  background: "none", border: "none", color: S.action.quietInk,
  fontSize: 13.5, fontWeight: 700, cursor: "pointer", fontFamily: "inherit",
}
const note: React.CSSProperties = {
  margin: 0, fontSize: 12.5, color: S.text.muted, lineHeight: "18px",
}

const libraryNote: React.CSSProperties = {
  display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5, lineHeight: "18px",
  color: S.text.secondary, background: S.pageFlat, border: `1px solid ${S.borderSoft}`,
  borderRadius: 10, padding: "9px 12px",
}

// Small print, and deliberately not a warning: nothing has gone wrong, this is
// how the tool works. Muted, one line, above the fields it describes.
const disclaimer: React.CSSProperties = {
  margin: "-4px 0 2px", fontSize: 12.5, color: S.text.muted, lineHeight: "18px",
}
