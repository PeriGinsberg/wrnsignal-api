"use client"

// Network Tracker — CSV / XLSX import wizard (IMPORT.md, and for the coach-run
// path docs/network-tracker/coach-contacts-import.md). Upload → we guess →
// check → confirm → import. The file stays in browser state and is re-uploaded
// to commit, so no server-side session.
//
// A coach can run this on a client's board, so WHOSE BOARD IS THIS shows on
// every step and has to be confirmed by name before anything is written. The
// name comes from the server, for the subject it authorised, never from the
// URL: a page that displayed the id it was given would confirm nothing.

import { useCallback, useEffect, useRef, useState } from "react"
import { T, headline, eyebrow, card, selectDark, selectDarkOption } from "../../../../lib/dashboard-theme"
import { DeliverPanel } from "./DeliverPanel"
import { CompanyChoices, type CompanyChoice } from "./CompanyChoices"
import { authFetch, getToken, subjectId, withSubject } from "../authFetch"
import { IMPORT_FIELDS, type ImportField } from "../../../../lib/network-tracker/import-fields"
import { resolveImportedName, displayName } from "../../../../lib/network-tracker/parse-name"
import { UPDATABLE_LABEL } from "../../../../lib/network-tracker/import-resolve"

type Subject = { id: string; name: string | null; isCoachView: boolean }
type Disposition = "create" | "update" | "skip_duplicate_email" | "skip_duplicate_name" | "skip_conflict" | "skip_invalid"
type DryRow = {
  rowNum: number
  disposition: Disposition
  display: string
  company: string
  companyAction: "none" | "match_domain" | "match_name" | "match_alias" | "match_chosen" | "create"
  emailDropped: boolean
  detail: string | null
  /** On an update: each field the file changes, old value and new. */
  changes?: { field: string; from: string | null; to: string }[] | null
}
type DryRun = {
  summary: Record<string, number>
  rows: DryRow[]
  companiesToCreate: { name: string; domain: string | null }[]
  domainBackfills: { name: string; domain: string | null }[]
  companyChoices?: CompanyChoice[]
  aliasesToSave?: { companyName: string; alias: string }[]
}

type Preview = {
  subject: Subject
  sheets: string[]
  sheet: string
  headerRow: number
  headers: string[]
  sampleRows: string[][]
  guessedMapping: (ImportField | null)[]
  totalRows: number
  dryRun: DryRun | null
  /** Present for a client networking workbook (Contacts + Segments + Messages). */
  workbook?: WorkbookPreview | null
}
type WorkbookIssue = { tab: string; row: number | null; level: "error" | "warning"; message: string }
type WorkbookPreview = {
  segments: number
  messages: number
  messageSets: string[]
  touch1Ready: number
  touch1Missing: number
  issues: WorkbookIssue[]
}
type Result = {
  subject: Subject
  imported: number
  updated?: number
  updateFailures?: { display: string; reason: string }[]
  summary: Record<string, number>
  companiesCreated: { name: string; domain: string | null }[]
  domainBackfills: { name: string; domain: string | null }[]
  skipped: { rowNum: number; display: string; disposition: Disposition; detail: string | null }[]
  insertFailures: { display: string; reason: string }[]
  defaultsApplied: string[]
  library?: { segments: number; messages: number; segmentsRemoved: number; messagesRemoved: number } | { error: string } | null
}

const DISPOSITION_LABEL: Record<Disposition, string> = {
  create: "Will be created",
  update: "Will be updated",
  skip_duplicate_email: "Skip: email already on the board",
  skip_duplicate_name: "Skip: same name at that company",
  skip_conflict: "Skip: domain and company name disagree",
  skip_invalid: "Skip: not enough to file it",
}

const CHANGE_LABEL: Record<string, string> = UPDATABLE_LABEL
const clip = (s: string) => (s.length > 60 ? `${s.slice(0, 60)}…` : s)

async function authForm(url: string, form: FormData) {
  const token = await getToken()
  // withSubject carries ?client_profile_id= so the write lands on the client's
  // board and not the coach's own.
  const res = await fetch(withSubject(url), { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form })
  const j = await res.json().catch(() => ({}))
  return { res, j }
}

export default function ImportPage() {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [mapping, setMapping] = useState<(ImportField | null)[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  // The coach's answer per workbook company that looks like one on the board:
  // lowercased workbook name -> company id, or "create".
  const [choices, setChoices] = useState<Record<string, string>>({})

  // WHICH CAMPAIGN THIS LIST IS FOR.
  //
  // Defaulted, not demanded. A client has one campaign running at a time, and
  // making the coach answer a question whose answer is almost always the top
  // of the list would put a toll on an action that worked before campaigns
  // existed. The picker only appears when there is more than one, or when the
  // coach wants to see what it chose.
  const [campaigns, setCampaigns] = useState<{ id: string; name: string; submitted_at: string | null }[]>([])
  const [campaignId, setCampaignId] = useState<string>("")
  // Bumped after an import, so Deliver re-reads the library size.
  const [deliverRefresh, setDeliverRefresh] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)

  const isCoachView = subjectId() !== null
  const subject = result?.subject ?? preview?.subject ?? null
  // The name from the server, for the board this page is pointed at. It arrives
  // with the first preview, but the banner has to say whose board this is
  // BEFORE a file is chosen, so it is also fetched on mount. Without that the
  // header reads "Importing into ..." at exactly the moment a coach is deciding
  // whether they are in the right place.
  const [rosterName, setRosterName] = useState<string | null>(null)
  const boardName = subject?.name ?? rosterName

  useEffect(() => {
    const id = subjectId()
    if (!id) return
    let alive = true
    void (async () => {
      try {
        const res = await authFetch("/api/coach/clients")
        const j = await res.json().catch(() => ({}))
        const hit = (j?.clients ?? []).find((c: any) => c.client_profile_id === id)
        if (alive && hit) setRosterName(hit.name ?? hit.email ?? null)
      } catch {
        // The preview will supply the name a moment later; a failed roster
        // lookup should not block the page.
      }
    })()
    return () => { alive = false }
  }, [])

  // The client's open campaigns, newest first. A board with none is the
  // ordinary case at cutover and the picker simply does not appear.
  useEffect(() => {
    const id = subjectId()
    if (!id) return
    let alive = true
    void (async () => {
      try {
        const res = await authFetch(`/api/coach/briefs?client_profile_id=${encodeURIComponent(id)}`)
        const j = await res.json().catch(() => ({}))
        const open = (j?.briefs ?? []).filter((b: any) => b.status === "submitted")
        if (!alive) return
        setCampaigns(open)
        // The newest is what this upload is almost certainly for.
        if (open[0]) setCampaignId(open[0].id)
      } catch {
        // No campaign attached, which is what every import did before
        // campaigns existed. The import still works.
      }
    })()
    return () => { alive = false }
  }, [])

  const runPreview = useCallback(
    async (f: File, opts: { sheet?: string; headerRow?: number; mapping?: (ImportField | null)[]; choices?: Record<string, string> } = {}) => {
      setBusy(true); setErr(null)
      try {
        const form = new FormData()
        form.append("file", f)
        if (opts.sheet) form.append("sheet", opts.sheet)
        if (opts.headerRow != null) form.append("headerRow", String(opts.headerRow))
        if (opts.mapping) form.append("mapping", JSON.stringify(opts.mapping))
        if (opts.choices) form.append("choices", JSON.stringify(opts.choices))
        const { res, j } = await authForm("/api/network/import/preview", form)
        if (!res.ok || !j?.ok) throw new Error(j?.error || `Preview failed (${res.status})`)
        setPreview(j)
        if (!opts.mapping) setMapping(j.guessedMapping)
      } catch (e: any) {
        setErr(e?.message || String(e)); setPreview(null)
      } finally {
        setBusy(false)
      }
    },
    [],
  )

  function onPick(f: File | null) {
    setResult(null); setPreview(null); setErr(null); setConfirmed(false); setChoices({})
    setFile(f)
    if (f) void runPreview(f)
  }

  async function commit() {
    if (!file || !preview) return
    setBusy(true); setErr(null)
    try {
      const form = new FormData()
      form.append("file", file)
      form.append("sheet", preview.sheet)
      form.append("headerRow", String(preview.headerRow))
      form.append("mapping", JSON.stringify(mapping))
      form.append("choices", JSON.stringify(choices))
      if (preview.subject.name) form.append("confirmName", preview.subject.name)
      // Sent only when the coach chose one. Empty means "work it out", which
      // is the most recent open campaign.
      if (campaignId) form.append("brief_id", campaignId)
      const { res, j } = await authForm("/api/network/import/commit", form)
      if (!res.ok || !j?.ok) throw new Error(j?.error || `Import failed (${res.status})`)
      setResult(j)
      setDeliverRefresh((n) => n + 1)
    } catch (e: any) {
      setErr(e?.message || String(e))
    } finally {
      setBusy(false)
    }
  }

  const nameColIndex = mapping.indexOf("name")
  const showSplit = nameColIndex >= 0 && mapping.indexOf("first_name") < 0 && mapping.indexOf("last_name") < 0
  const dry = preview?.dryRun ?? null
  // With no name column every row is skipped as "not enough to file", and an
  // import of 0 reads as success. Usually the header row is wrong.
  const hasNameColumn = mapping.some((m) => m === "first_name" || m === "last_name" || m === "name")
  const unanswered = (dry?.companyChoices ?? []).filter((q) => q.choice === null)
  const canCommit = Boolean(dry) && hasNameColumn && unanswered.length === 0 && (!isCoachView || confirmed) && !busy

  // One answer re-checks the import, so the counts and the rows below show
  // what the answer does before anything is written.
  function answer(name: string, value: string) {
    if (!file || !preview) return
    const next = { ...choices, [name.trim().toLowerCase()]: value }
    setChoices(next)
    void runPreview(file, { sheet: preview.sheet, headerRow: preview.headerRow, mapping, choices: next })
  }

  return (
    <main style={{ padding: "24px", maxWidth: 1100, margin: "0 auto" }}>
      <div style={eyebrow}>NETWORK TRACKER</div>
      <h1 style={{ ...headline, marginTop: 6 }}>Import contacts</h1>

      {/* Deliver campaign, read from the server, so it is here whenever the
          coach comes back. Coach view only: a client does not deliver to themselves. */}
      {isCoachView && (
        <DeliverPanel boardName={boardName} refreshKey={deliverRefresh} primaryBtn={primaryBtn} secondaryBtn={secondaryBtn} />
      )}

      {/* Whose board. On every step, not just the confirm. */}
      {isCoachView && (
        <div style={{ ...card, marginTop: 12, padding: "12px 14px", borderColor: T.BORDER_SOFT, display: "flex", gap: 10, alignItems: "baseline", flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, fontWeight: 900, letterSpacing: 0.4, textTransform: "uppercase", color: T.DIM }}>Importing into</span>
          <span style={{ fontSize: 15, fontWeight: 900, color: T.TEXT }}>{boardName ?? "…"}</span>
          <span style={{ fontSize: 12, color: T.MUTED }}>their networking board, not yours</span>
        </div>
      )}

      <p style={{ color: T.MUTED, fontSize: 13, marginTop: 10 }}>
        Upload a CSV or Excel file. We&apos;ll guess the columns, show you exactly what would be created, and change nothing until you say so.
      </p>

      {/* file picker */}
      <div style={{ marginTop: 18, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <input ref={fileInput} type="file" accept=".csv,.xlsx" onChange={(e) => onPick(e.target.files?.[0] ?? null)} style={{ display: "none" }} />
        <button onClick={() => fileInput.current?.click()} style={primaryBtn}>
          {file ? "Choose a different file" : "Choose a file"}
        </button>
        {file && <span style={{ color: T.MUTED, fontSize: 13 }}>{file.name}</span>}
        {busy && <span style={{ color: T.DIM, fontSize: 12 }}>Working…</span>}
      </div>

      {err && <div style={{ ...card, marginTop: 16, padding: 14, background: T.ERROR_BG, borderColor: "rgba(255,120,120,0.35)", color: T.ERROR, fontSize: 13 }}>{err}</div>}

      {/* result */}
      {result && (
        <div style={{ ...card, marginTop: 18, padding: 20 }}>
          <div style={{ color: T.TEXT, fontSize: 16, fontWeight: 900 }}>
            Imported {result.imported} contact{result.imported === 1 ? "" : "s"}
            {result.updated ? `, updated ${result.updated}` : ""}
            {result.subject.name ? ` on ${result.subject.name}'s board` : ""}.
          </div>
          <ul style={{ color: T.MUTED, fontSize: 13, marginTop: 10, lineHeight: "22px", paddingLeft: 18 }}>
            {result.companiesCreated.length > 0 && <li>Companies created: {result.companiesCreated.length} ({result.companiesCreated.slice(0, 6).map((c) => c.name).join(", ")}{result.companiesCreated.length > 6 ? "…" : ""})</li>}
            {result.domainBackfills.length > 0 && <li>Domains filled in on existing companies: {result.domainBackfills.map((b) => `${b.name} → ${b.domain}`).join(", ")}</li>}
            {result.skipped.length > 0 && <li>Skipped: {result.skipped.length}</li>}
            {(result.updateFailures?.length ?? 0) > 0 && <li style={{ color: T.WRN_ORANGE }}>Could not be updated: {result.updateFailures!.map((f) => `${f.display} (${f.reason})`).join("; ")}</li>}
            {result.insertFailures.length > 0 && <li style={{ color: T.WRN_ORANGE }}>Could not be written: {result.insertFailures.map((f) => `${f.display} (${f.reason})`).join("; ")}</li>}
            {result.library && "error" in result.library && <li style={{ color: T.WRN_ORANGE }}>{result.library.error}</li>}
            {result.library && "messages" in result.library && (
              <li>
                Message library saved: {result.library.messages} message{result.library.messages === 1 ? "" : "s"}, {result.library.segments} segment{result.library.segments === 1 ? "" : "s"}
                {result.library.messagesRemoved + result.library.segmentsRemoved > 0 ? ` (${result.library.messagesRemoved + result.library.segmentsRemoved} no longer in the file removed)` : ""}. Drafts now open prefilled.
              </li>
            )}
            <li>Defaults applied: {result.defaultsApplied.join("; ")}</li>
          </ul>
          <a href={withSubject("/dashboard/network/contacts")} style={{ ...primaryBtn, display: "inline-block", marginTop: 14, textDecoration: "none" }}>
            See imported contacts →
          </a>

        </div>
      )}

      {/* preview / mapping */}
      {preview && !result && (
        <div style={{ marginTop: 20 }}>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
            {preview.sheets.length > 1 && (
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: T.MUTED }}>
                Sheet
                <select value={preview.sheet} onChange={(e) => file && runPreview(file, { sheet: e.target.value })} style={{ ...selectDark, width: "auto", height: 34 }}>
                  {preview.sheets.map((s) => <option key={s} value={s} style={selectDarkOption}>{s}</option>)}
                </select>
              </label>
            )}
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: T.MUTED }}>
              Header row
              <select
                value={preview.headerRow}
                onChange={(e) => file && runPreview(file, { sheet: preview.sheet, headerRow: Number(e.target.value) })}
                style={{ ...selectDark, width: "auto", height: 34 }}
              >
                {Array.from({ length: Math.min(10, preview.headerRow + preview.sampleRows.length + 1) }, (_, i) => (
                  <option key={i} value={i} style={selectDarkOption}>Row {i + 1}</option>
                ))}
              </select>
            </label>
            <span style={{ color: T.DIM, fontSize: 12 }}>{preview.totalRows} data rows</span>
          </div>

          {/* column mapping */}
          <div style={{ ...eyebrow, color: T.MUTED, marginTop: 20, marginBottom: 10 }}>Map columns</div>
          <div style={{ overflowX: "auto", border: `1px solid ${T.BORDER_SOFT}`, borderRadius: 12 }}>
            <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 720, fontSize: 12.5 }}>
              <thead><tr>{["Source column", "Import as", "Samples"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>
                {preview.headers.map((h, ci) => (
                  <tr key={ci} style={{ borderTop: `1px solid ${T.BORDER_SOFT}` }}>
                    <td style={{ ...td, fontWeight: 700 }}>{h || <span style={{ color: T.DIM }}>(column {ci + 1})</span>}</td>
                    <td style={td}>
                      <select
                        value={mapping[ci] ?? ""}
                        onChange={(e) => {
                          setMapping((m) => m.map((v, j) => (j === ci ? ((e.target.value || null) as ImportField | null) : v)))
                          setPreview((p) => (p ? { ...p, dryRun: null } : p)) // mapping changed, the dry run is stale
                          setConfirmed(false)
                        }}
                        style={{ ...selectDark, height: 32, fontSize: 12, width: 190 }}
                      >
                        <option value="" style={selectDarkOption}>Don&apos;t import</option>
                        {IMPORT_FIELDS.map((f) => <option key={f.field} value={f.field} style={selectDarkOption}>{f.label}</option>)}
                      </select>
                    </td>
                    <td style={{ ...td, color: T.MUTED }}>
                      {preview.sampleRows.slice(0, 3).map((r) => (r[ci] ?? "").toString().trim()).filter(Boolean).slice(0, 3).join(" · ") || "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* name-split preview */}
          {showSplit && (
            <>
              <div style={{ ...eyebrow, color: T.MUTED, marginTop: 20, marginBottom: 10 }}>Name split (first 10)</div>
              <div style={{ overflowX: "auto", border: `1px solid ${T.BORDER_SOFT}`, borderRadius: 12 }}>
                <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 520, fontSize: 12.5 }}>
                  <thead><tr>{["Source name", "First", "Last", ""].map((h, i) => <th key={i} style={th}>{h}</th>)}</tr></thead>
                  <tbody>
                    {preview.sampleRows.map((r, ri) => {
                      const raw = (r[nameColIndex] ?? "").toString()
                      const s = resolveImportedName(raw)
                      return (
                        <tr key={ri} style={{ borderTop: `1px solid ${T.BORDER_SOFT}` }}>
                          <td style={td}>{raw || "-"}</td>
                          <td style={{ ...td, color: T.MUTED }}>{s.first_name || <span style={{ color: T.DIM }}>-</span>}</td>
                          <td style={td}>{s.last_name || "-"}</td>
                          <td style={td}>{s.nonPerson && <span style={{ color: T.WRN_ORANGE, fontSize: 10, fontWeight: 800 }}>not a person?</span>}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* dry run */}
          {!dry && (
            <div style={{ marginTop: 20, display: "flex", gap: 12, alignItems: "center" }}>
              <button onClick={() => file && runPreview(file, { sheet: preview.sheet, headerRow: preview.headerRow, mapping, choices })} disabled={busy} style={{ ...primaryBtn, opacity: busy ? 0.6 : 1 }}>
                {busy ? "Checking…" : "Check this import"}
              </button>
              <span style={{ color: T.DIM, fontSize: 12 }}>Reads the board and shows what would happen. Writes nothing.</span>
            </div>
          )}

          {dry && (
            <>
              {(dry.companyChoices?.length ?? 0) > 0 && (
                <CompanyChoices questions={dry.companyChoices!} boardName={boardName} busy={busy} onAnswer={answer} />
              )}

              <div style={{ ...eyebrow, color: T.MUTED, marginTop: 24, marginBottom: 10 }}>What this import would do</div>
              <div style={{ ...card, padding: 16 }}>
                <div style={{ fontSize: 15, fontWeight: 900, color: T.TEXT }}>
                  {dry.summary.create} contact{dry.summary.create === 1 ? "" : "s"} created
                  {dry.summary.update ? `, ${dry.summary.update} updated` : ""}
                  {boardName ? ` on ${boardName}'s board` : ""}, {dry.summary.total - dry.summary.create - (dry.summary.update ?? 0)} skipped.
                </div>
                <ul style={{ color: T.MUTED, fontSize: 13, marginTop: 10, lineHeight: "22px", paddingLeft: 18 }}>
                  <li>Companies: {dry.summary.companiesMatched} matched, {dry.summary.companiesCreated} created{dry.summary.domainsBackfilled ? `, ${dry.summary.domainsBackfilled} domain${dry.summary.domainsBackfilled === 1 ? "" : "s"} filled in` : ""}</li>
                  {dry.summary.update > 0 && <li>Already on the board, updated with what the file adds: {dry.summary.update}. A filled cell replaces the old value; a blank cell erases nothing.</li>}
                  {dry.summary.skip_duplicate_email > 0 && <li>Already on the board by email, nothing new: {dry.summary.skip_duplicate_email}</li>}
                  {dry.summary.skip_duplicate_name > 0 && <li>Already on the board by name, nothing new: {dry.summary.skip_duplicate_name}</li>}
                  {dry.summary.skip_conflict > 0 && <li style={{ color: T.WRN_ORANGE }}>Domain and company name disagree: {dry.summary.skip_conflict}</li>}
                  {dry.summary.skip_invalid > 0 && <li>Not enough to file: {dry.summary.skip_invalid}</li>}
                  {dry.summary.emailDropped > 0 && <li>Created with the email left blank (the cell was not an address): {dry.summary.emailDropped}</li>}
                  {preview?.workbook
                    ? <li>Relationship: <strong>affinity</strong> for alums, <strong>recruiter</strong> for the Recruiter message set, otherwise <strong>cold</strong>. Stage <strong>identified</strong>.</li>
                    : <li>Every new contact gets relationship <strong>cold</strong>, stage <strong>identified</strong>, priority blank.</li>}
                </ul>
                {(dry.aliasesToSave?.length ?? 0) > 0 && (
                  <div style={{ color: T.MUTED, fontSize: 12.5, marginTop: 8 }}>
                    Remembered for next time: {dry.aliasesToSave!.map((a) => `"${a.alias}" is ${a.companyName}`).join("; ")}
                  </div>
                )}
                {dry.companiesToCreate.length > 0 && (
                  <div style={{ color: T.MUTED, fontSize: 12.5, marginTop: 8 }}>
                    New companies: {dry.companiesToCreate.map((c) => c.name + (c.domain ? ` (${c.domain})` : "")).join(", ")}
                  </div>
                )}
              </div>
              {preview?.workbook && <WorkbookSummary wb={preview.workbook} />}

              <div style={{ overflowX: "auto", border: `1px solid ${T.BORDER_SOFT}`, borderRadius: 12, marginTop: 12, maxHeight: 420, overflowY: "auto" }}>
                <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 720, fontSize: 12.5 }}>
                  <thead><tr>{["Row", "Name", "Company", "What happens", "Why"].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
                  <tbody>
                    {dry.rows.map((r) => (
                      <tr key={r.rowNum} style={{ borderTop: `1px solid ${T.BORDER_SOFT}` }}>
                        <td style={{ ...td, color: T.DIM }}>{r.rowNum}</td>
                        <td style={{ ...td, fontWeight: 700 }}>{r.display || <span style={{ color: T.DIM }}>-</span>}</td>
                        <td style={{ ...td, color: T.MUTED }}>{r.company || "-"}{r.companyAction === "create" ? " (new)" : ""}</td>
                        <td style={{ ...td, color: r.disposition === "create" || r.disposition === "update" ? T.TEXT : T.MUTED, whiteSpace: "nowrap" }}>{DISPOSITION_LABEL[r.disposition]}</td>
                        <td style={{ ...td, color: T.DIM }}>
                          {r.changes?.length
                            ? r.changes.map((c) => (
                                <div key={c.field}>
                                  <strong style={{ color: T.MUTED }}>{CHANGE_LABEL[c.field] ?? c.field}:</strong>{" "}
                                  {c.from ? <><span style={{ textDecoration: "line-through" }}>{clip(c.from)}</span> → </> : ""}{clip(c.to)}
                                </div>
                              ))
                            : r.detail ?? (r.emailDropped ? "Email cell was not an address." : "")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* confirm the client, then commit */}
              {isCoachView && (
                <div style={{ ...card, marginTop: 16, padding: 16, borderColor: T.BORDER_SOFT }}>
                  <div style={{ ...eyebrow, color: T.MUTED, marginBottom: 8 }}>Confirm the client</div>
                  <label style={{ display: "flex", gap: 10, alignItems: "flex-start", cursor: "pointer" }}>
                    <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} style={{ marginTop: 3 }} />
                    <span style={{ fontSize: 13.5, color: T.TEXT }}>
                      These {dry.summary.create + (dry.summary.update ?? 0)} contacts belong to <strong>{boardName ?? "this client"}</strong> and should be added to or updated on their networking board.
                    </span>
                  </label>

                  {campaigns.length > 0 && (
                    <div style={{ marginTop: 14 }}>
                      <div style={{ ...eyebrow, color: T.MUTED, marginBottom: 6 }}>Campaign</div>
                      <select
                        value={campaignId}
                        onChange={(e) => setCampaignId(e.target.value)}
                        style={{ ...selectDark, minWidth: 260 }}
                      >
                        {campaigns.map((c) => (
                          <option key={c.id} value={c.id} style={selectDarkOption}>{c.name}</option>
                        ))}
                        {/* An upload that belongs to no campaign is a real
                            answer, not an oversight: the list may predate the
                            brief or be a one-off. */}
                        <option value="" style={selectDarkOption}>No campaign</option>
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div style={{ marginTop: 16, display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                <button onClick={commit} disabled={!canCommit} style={{ ...primaryBtn, opacity: canCommit ? 1 : 0.5, cursor: canCommit ? "pointer" : "not-allowed" }}>
                  {busy ? "Importing…" : `Import ${dry.summary.create} contact${dry.summary.create === 1 ? "" : "s"}${dry.summary.update ? `, update ${dry.summary.update}` : ""}${boardName ? ` on ${boardName}'s board` : ""}`}
                </button>
                <span style={{ color: T.DIM, fontSize: 12 }}>Contacts already on the board only change where the file has a value; blank cells erase nothing.</span>
              </div>
              {unanswered.length > 0 && (
                <div style={{ marginTop: 10, color: T.WRN_ORANGE, fontSize: 13 }} data-testid="choices-pending">
                  Import is off until you choose Match or Create new for {unanswered.length === 1 ? "1 company" : `${unanswered.length} companies`} above.
                </div>
              )}
              {!hasNameColumn && (
                <div style={{ marginTop: 10, color: T.WRN_ORANGE, fontSize: 13 }}>
                  Import is off: no column is mapped to First name, Last name or Name, so every row would be skipped. Check that the Header row above is the row with your column names, then map a name column.
                </div>
              )}
            </>
          )}
        </div>
      )}
    </main>
  )
}

const primaryBtn: React.CSSProperties = {
  background: T.GRAD_PRIMARY, color: T.INK_ON_ACCENT, fontWeight: 900, fontSize: 13,
  border: "none", borderRadius: 12, padding: "11px 18px", cursor: "pointer",
}
const secondaryBtn: React.CSSProperties = {
  background: "transparent", color: T.TEXT, fontWeight: 800, fontSize: 13,
  border: `1px solid ${T.BORDER_SOFT}`, borderRadius: 12, padding: "10px 16px", cursor: "pointer",
}
const th: React.CSSProperties = {
  textAlign: "left", padding: "9px 12px", fontSize: 10, fontWeight: 900, letterSpacing: 0.4,
  textTransform: "uppercase", color: T.DIM, background: T.NAV_DEFAULT_BG, whiteSpace: "nowrap",
}
const td: React.CSSProperties = { padding: "8px 12px", color: T.TEXT, verticalAlign: "middle" }

// The client networking workbook's Segments and Messages tabs: what the import
// will save alongside the contacts, and anything that will not load. Errors
// are rows dropped; warnings are contacts whose drafts would open empty.
function WorkbookSummary({ wb }: { wb: WorkbookPreview }) {
  const errors = wb.issues.filter((i) => i.level === "error")
  const warnings = wb.issues.filter((i) => i.level === "warning")
  return (
    <div style={{ ...card, padding: 16, marginTop: 12 }} data-testid="workbook-summary">
      <div style={{ fontSize: 15, fontWeight: 900, color: T.TEXT }}>
        Message library: {wb.messages} message{wb.messages === 1 ? "" : "s"} in {wb.messageSets.length} set{wb.messageSets.length === 1 ? "" : "s"}, {wb.segments} segment{wb.segments === 1 ? "" : "s"}.
      </div>
      <ul style={{ color: T.MUTED, fontSize: 13, marginTop: 10, lineHeight: "22px", paddingLeft: 18 }}>
        <li>Touch 1 ready for {wb.touch1Ready} contact{wb.touch1Ready === 1 ? "" : "s"}{wb.touch1Missing ? `, missing for ${wb.touch1Missing}` : ""}.</li>
        <li>Importing replaces this board's message library and segments with the file's.</li>
        {[...errors, ...warnings].slice(0, 12).map((i, n) => (
          <li key={n} style={{ color: i.level === "error" ? T.WRN_ORANGE : T.MUTED }}>
            {i.tab}{i.row ? ` row ${i.row}` : ""}: {i.message}
          </li>
        ))}
        {errors.length + warnings.length > 12 && <li>…and {errors.length + warnings.length - 12} more.</li>}
      </ul>
    </div>
  )
}
