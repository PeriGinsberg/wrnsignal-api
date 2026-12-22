// app/api/network/import/commit/route.ts
// POST the file again (multipart) + the confirmed { sheet, headerRow, mapping }.
// Re-parses, RE-RESOLVES from scratch against the board, creates companies,
// backfills a matched company's missing domain, inserts new contacts, updates
// contacts already on the board with what the file adds (filled cells only),
// and returns a result in the same shape as the dry run.
//
// NO LONGER OWNER-ONLY — the reversal is described in
// docs/network-tracker/coach-contacts-import.md. This route was owner-only so
// that a coach appending ?client_profile_id= could not import onto a client's
// board, and importing onto a client's board is now what it is for. The subject
// is read and authorised by resolveRequestScope against coach_clients, and
// REQUIRED.write is `full`, so `view` and `annotate` coaches are refused.
// Delete, reminders and link-application stay owner-only.
//
// The dry run is advisory. Resolution runs again here because the board can
// change between the two calls, and the database at commit time is the truth.

import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../_lib/cors"
import { errorStatus } from "../../../_lib/routeError"
import { getSupabaseAdmin } from "@/lib/collab/identity"
import { createdBy, editedBy, resolveRequestScope } from "@/lib/collab/scope"
import { parseFile, dataRows, MAX_ROWS } from "@/lib/network-tracker/import-parse"
import { detectHeaderRow } from "@/lib/network-tracker/import-parse"
import { resolveDelegation } from "@/lib/collab/delegation"
import { sourceHash } from "@/lib/networking-plan/job"
import { resolveBriefId } from "@/lib/briefs/resolve"
import { matchOrCreateCompany } from "@/lib/network-tracker/company"
import { buildSourceRows, loadBoardState, loadSubjectName } from "@/lib/network-tracker/import-load"
import { readChoices, resolveImport, type AliasToSave } from "@/lib/network-tracker/import-resolve"
import type { ImportField } from "@/lib/network-tracker/import-fields"
import { readClientWorkbook, saveClientWorkbookLibrary } from "@/lib/network-tracker/client-workbook-load"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

const CHUNK = 200

export async function OPTIONS(req: NextRequest) { return corsOptionsResponse(req.headers.get("origin")) }

export async function POST(req: NextRequest) {
  try {
    const supabase = getSupabaseAdmin()
    const scope = await resolveRequestScope(req, supabase, { require: "write" })

    const form = await req.formData()
    const file = form.get("file") as File | null
    if (!file) return withCorsJson(req, { ok: false, error: "No file uploaded." }, 400)
    const filename = file.name || "upload"
    const sheet = (form.get("sheet") as string | null) || undefined
    const headerRow = Number(form.get("headerRow") ?? 0)
    let mapping: (ImportField | null)[]
    try {
      mapping = JSON.parse((form.get("mapping") as string) || "[]")
    } catch {
      return withCorsJson(req, { ok: false, error: "Bad mapping." }, 400)
    }
    // Same rule as the Import button: with no name column every row is skipped
    // and the import "succeeds" with 0 added, which is what a wrong header row
    // looks like. Refused before anything is written, the library included.
    if (!mapping.some((m) => m === "first_name" || m === "last_name" || m === "name")) {
      return withCorsJson(req, { ok: false, error: "No column is mapped to First name, Last name or Name. Check the header row and the mapping. Nothing was changed." }, 400)
    }

    // The coach confirms the client's NAME, and the name they confirmed is
    // checked against the board this request is actually authorised for. A
    // confirmation the server does not verify is decoration.
    const confirmedName = (form.get("confirmName") as string | null) ?? null
    // Which campaign this upload belongs to. Optional: the import screen
    // defaults it to the most recent open campaign and only sends an id when
    // the coach picked a different one.
    const briefIdParam = (form.get("brief_id") as string | null) ?? null
    const subjectName = await loadSubjectName(supabase, scope.subjectId)
    if (scope.actorRole === "coach") {
      if (!confirmedName) {
        return withCorsJson(req, { ok: false, error: "Confirm the client's name before importing." }, 400)
      }
      if (confirmedName.trim().toLowerCase() !== (subjectName ?? "").trim().toLowerCase()) {
        return withCorsJson(req, { ok: false, error: "That name does not match the board you are importing into. Nothing was changed." }, 409)
      }
    }

    const buffer = Buffer.from(await file.arrayBuffer())
    let grid: string[][]
    try {
      ;({ grid } = await parseFile(buffer, filename, sheet))
    } catch (e: any) {
      console.error("[import/commit] parse failed:", e?.stack || e?.message, "file:", filename)
      return withCorsJson(req, { ok: false, error: "We couldn't read this file. Try re-saving it as CSV or a standard .xlsx." }, 422)
    }
    const rows = dataRows(grid, Number.isFinite(headerRow) ? headerRow : 0)
    if (rows.length > MAX_ROWS)
      return withCorsJson(req, { ok: false, error: `That file has ${rows.length} rows. The import handles up to ${MAX_ROWS}.` }, 400)

    const board = await loadBoardState(supabase, scope.subjectId)
    const resolved = resolveImport({
      rows: buildSourceRows(rows, mapping, Number.isFinite(headerRow) ? headerRow : 0),
      ...board,
      choices: readChoices(form),
    })
    // A company that only looks like one on the board is the coach's call, made
    // in the preview. Refused before anything is written if one is unanswered,
    // which also catches a company added to the board since the preview.
    if (resolved.summary.needsChoice > 0) {
      const names = resolved.companyChoices.filter((q) => q.choice === null).map((q) => q.name)
      return withCorsJson(req, {
        ok: false,
        error: `Choose Match or Create new for ${names.length === 1 ? "this company" : "these companies"} first: ${names.join(", ")}. Nothing was changed.`,
      }, 409)
    }

    // ── 1. companies this file introduces ──
    const attribution = createdBy(scope)
    const refToId = new Map<string, string>()
    for (const plan of resolved.companiesToCreate) {
      const id = await matchOrCreateCompany(supabase, scope.subjectId, plan.name, attribution, plan.domain)
      refToId.set(plan.key, id)
    }

    // ── 2. domain onto a company matched by name that had none ──
    let domainsBackfilled = 0
    for (const b of resolved.domainBackfills) {
      const { error } = await supabase
        .from("network_companies")
        .update({ domain: b.domain, edited_by_role: attribution.created_by_role, edited_by_id: attribution.created_by_id, edited_at: new Date().toISOString() })
        .eq("id", b.id)
        .eq("client_profile_id", scope.subjectId)
        .is("domain", null) // never overwrite a domain someone already set
      if (error) console.warn("[import/commit] domain backfill failed:", b.name, error.message)
      else domainsBackfilled++
    }

    // ── 2b. the workbook's name, remembered on a company the coach matched ──
    // So the next import matches it without asking. Best effort: the contacts
    // are filed correctly either way.
    let aliasesSaved = 0
    for (const [id, names] of groupAliases(resolved.aliasesToSave)) {
      const current = board.companies.find((c) => c.id === id)?.aliases ?? []
      const have = new Set(current.map((a) => a.trim().toLowerCase()))
      const add = names.filter((n) => !have.has(n.trim().toLowerCase()))
      if (!add.length) continue
      const { error } = await supabase
        .from("network_companies")
        .update({ aliases: [...current, ...add] })
        .eq("id", id)
        .eq("client_profile_id", scope.subjectId)
      if (error) console.warn("[import/commit] alias not saved:", id, error.message)
      else aliasesSaved += add.length
    }

    // ── 3. contacts ──
    const creates = resolved.rows.filter((r) => r.disposition === "create" && r.insert)
    const payload = creates.map((r) => ({
      client_profile_id: scope.subjectId,
      ...attribution,
      company_id: r.companyRef ? (refToId.get(r.companyRef) ?? r.companyRef) : null,
      // relationship / priority / segment / additional_info come from the mapped
      // columns when the file has them and fall back to the locked defaults when
      // it does not — resolveImport decides which. `stage` is deliberately
      // absent so the column default ('identified') applies.
      ...r.insert!,
      source: "import",
    }))

    let imported = 0
    const insertFailures: { display: string; reason: string }[] = []
    // key -> id, so the contact-method notes below can find the row they belong
    // to. Same key shape the resolver dedupes on.
    const insertedIds = new Map<string, string>()
    const keyOf = (r: { first_name: string; last_name: string; company_id: string | null }) =>
      `${r.first_name.trim().toLowerCase()}|${r.last_name.trim().toLowerCase()}|${r.company_id ?? ""}`
    const remember = (rows: any[] | null) => {
      for (const row of rows ?? []) insertedIds.set(keyOf(row), row.id)
    }

    const RETURNING = "id, first_name, last_name, company_id"
    for (let i = 0; i < payload.length; i += CHUNK) {
      const slice = payload.slice(i, i + CHUNK)
      const { data, error } = await supabase.from("network_contacts").insert(slice).select(RETURNING)
      if (!error) {
        imported += data?.length ?? 0
        remember(data)
        continue
      }
      // A chunk can fail on one bad row (a unique-index race, say). Retry the
      // slice one row at a time so a single collision cannot discard 199 good
      // contacts, and report what actually failed.
      for (const one of slice) {
        const { data: oneRow, error: rowErr } = await supabase
          .from("network_contacts").insert(one).select(RETURNING).maybeSingle()
        if (rowErr) {
          insertFailures.push({
            display: `${one.first_name} ${one.last_name}`.trim(),
            reason: rowErr.code === "23505" ? "Already on the board." : rowErr.message,
          })
        } else {
          imported++
          remember(oneRow ? [oneRow] : [])
        }
      }
    }

    // ── 3b. contacts already on the board that the file adds to ──
    // resolveImport decided which fields change (a filled cell replaces, a
    // blank one never erases). One row at a time: these are few, and a failure
    // on one must not lose the rest.
    let updated = 0
    const updateFailures: { display: string; reason: string }[] = []
    for (const r of resolved.rows) {
      if (r.disposition !== "update" || !r.update) continue
      const { error } = await supabase
        .from("network_contacts")
        .update({
          ...r.update.set,
          ...editedBy(scope),
        })
        .eq("id", r.update.id)
        .eq("client_profile_id", scope.subjectId)
      if (error) {
        console.warn("[import/commit] contact update failed:", r.display, error.message)
        updateFailures.push({
          display: r.display,
          reason: error.code === "23505" ? "That email is already on another contact." : error.message,
        })
      } else updated++
    }

    // ── 4. a non-email "contact method" is kept, not thrown away ──
    // "call her", a phone number, an assistant's name: the cell is not an
    // address so it cannot be the email, and deleting what someone typed is
    // worse than filing it. Logged as a system note against the contact, which
    // is where the client-run importer has always put it.
    const notes = creates
      .filter((r) => r.contactMethod)
      .map((r) => ({
        id: insertedIds.get(
          `${r.insert!.first_name.trim().toLowerCase()}|${r.insert!.last_name.trim().toLowerCase()}|${
            r.companyRef ? (refToId.get(r.companyRef) ?? r.companyRef) : ""
          }`,
        ),
        text: r.contactMethod as string,
      }))
      .filter((n) => n.id)
      .map((n) => ({
        contact_id: n.id,
        type: "note_logged",
        action_date: new Date().toISOString(),
        note: `Imported contact method: ${n.text}`,
        author_role: "system",
        author_id: null,
      }))
    let notesLogged = 0
    if (notes.length) {
      const { data, error } = await supabase.from("network_actions").insert(notes).select("id")
      if (error) console.warn("[import/commit] contact-method notes failed:", error.message)
      else notesLogged = data?.length ?? 0
    }

    // ── The Networking Plan's source rows ───────────────────────────────
    //
    // SAVED HERE, AT IMPORT, not when the plan is built.
    //
    // They were saved in /api/network/plan/run, which only fires when a coach
    // clicks Build Networking Plan WITH the workbook still attached. That is
    // the exact button the status bar exists to make reachable later, so a
    // coach who imported a list and walked away had no source, the status
    // endpoint answered "no_source", and the bar rendered nothing. The fix
    // for "you cannot get back to Build" cannot itself depend on having
    // already pressed Build.
    //
    // This is the same workbook: the commit re-posts the file, so the
    // "Outreach Messages" tab is in hand right here.
    //
    // Best effort. The contacts are already imported by this point and a
    // missing plan source must not fail that, but it IS logged: a silent
    // no-op here is what made the first attempt look like it worked.
    await savePlanSource(supabase, scope, buffer, filename, briefIdParam).catch((e) => {
      console.error("[import/commit] plan source not saved:", e?.message ?? e)
    })

    // ── The client networking workbook's Segments and Messages tabs ─────
    //
    // Only when the tab just imported IS the workbook's Contacts tab, so a
    // coach who deliberately imported some other tab does not also replace
    // the library. After the contacts, and reported rather than thrown: the
    // contacts are in, and a library problem is fixed by re-importing.
    let library: { segments: number; messages: number; segmentsRemoved: number; messagesRemoved: number } | { error: string } | null = null
    try {
      const sheets = (await parseFile(buffer, filename)).sheets
      const parsed = await readClientWorkbook(buffer, filename, sheets)
      const importedSheet = sheet ?? sheets[0]
      if (parsed && parsed.sheets.contacts === importedSheet) {
        library = await saveClientWorkbookLibrary(supabase, String(scope.subjectId), parsed, filename)
      }
    } catch (e: any) {
      console.error("[import/commit] message library not saved:", e?.stack || e?.message)
      library = { error: "The contacts imported, but the Segments and Messages tabs did not save. Import the file again to retry." }
    }

    return withCorsJson(req, {
      ok: true,
      subject: { id: String(scope.subjectId), name: subjectName, isCoachView: scope.actorRole === "coach" },
      imported,
      updated,
      updateFailures,
      summary: { ...resolved.summary, domainsBackfilled, aliasesSaved },
      companiesCreated: resolved.companiesToCreate.map((c) => ({ name: c.name, domain: c.domain })),
      domainBackfills: resolved.domainBackfills.map((b) => ({ name: b.name, domain: b.domain })),
      skipped: resolved.rows
        .filter((r) => r.disposition !== "create" && r.disposition !== "update")
        .map((r) => ({ rowNum: r.rowNum, display: r.display, disposition: r.disposition, detail: r.detail })),
      insertFailures,
      notesLogged,
      library,
      defaultsApplied: [
        "relationship = cold when the file does not map one",
        "stage = identified",
        "priority / segment / additional info blank unless mapped",
      ],
    }, 200)
  } catch (err: any) {
    const msg = err?.message || String(err)
    console.error("[import/commit]", err?.stack || msg)
    const status = errorStatus(err)
    if (status === 401) return withCorsJson(req, { ok: false, error: "Please sign in again." }, 401)
    if (status === 403) return withCorsJson(req, { ok: false, error: "You do not have full access to that client's board." }, 403)
    if (status === 404) return withCorsJson(req, { ok: false, error: "We couldn't find your profile." }, 404)
    return withCorsJson(req, { ok: false, error: "The import didn't finish. Some rows may have been created. Re-run the same file to finish; existing contacts are never duplicated." }, 500)
  }
}

/**
 * Store the "Outreach Messages" rows so Build Networking Plan can run later
 * without the file.
 *
 * A workbook with no such tab is NORMAL: plenty of imports are a plain
 * contact list. That is a no-op, not an error, which is why this returns
 * quietly rather than throwing.
 */
async function savePlanSource(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  scope: { actorId: string; subjectId: string | number; actorRole: string },
  buffer: Buffer,
  filename: string,
  briefId: string | null,
): Promise<void> {
  // A plan belongs to a coach-client relationship. An owner importing onto
  // their own board has none, and no plan.
  const { data: rel } = await supabase
    .from("coach_clients").select("id")
    .in("coach_profile_id", (await resolveDelegation(supabase, scope.actorId)).actingIds)
    .eq("client_profile_id", scope.subjectId)
    .eq("status", "active").maybeSingle()
  if (!rel) return

  const probe = await parseFile(buffer, filename)
  const tab = probe.sheets.find((x: string) => x.trim().toLowerCase() === "outreach messages")
  if (!tab) return

  const { grid } = await parseFile(buffer, filename, tab)
  const rows = dataRows(grid, detectHeaderRow(grid))
  if (!rows.length) return

  const { error } = await supabase.from("networking_plan_sources").upsert({
    coach_client_id: rel.id,
    client_profile_id: String(scope.subjectId),
    rows,
    source_hash: sourceHash(rows),
    file_name: filename,
    // WHICH CAMPAIGN THIS LIST IS FOR. The screen may have asked; if it did
    // not, it is the client's most recent open campaign, which is the one a
    // coach uploading a list is almost always working on. Null is fine: a
    // client with no campaign still has a list.
    brief_id: await resolveBriefId(supabase, rel.id, briefId),
    uploaded_by_id: scope.actorId,
    updated_at: new Date().toISOString(),
  }, { onConflict: "coach_client_id" })

  // CHECKED, not assumed. The first version of this did not look at the
  // error, which is how a save that never happened looked like one that had.
  if (error) throw new Error(`networking_plan_sources upsert failed: ${error.message}`)
}

function groupAliases(list: AliasToSave[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const a of list) out.set(a.id, [...(out.get(a.id) ?? []), a.alias])
  return out
}
