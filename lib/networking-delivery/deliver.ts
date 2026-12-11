// lib/networking-delivery/deliver.ts
// Deliver a networking campaign to a client. Replaces the per-client
// Networking Plan (lib/networking-plan), whose old jobs and history are left as
// they are.
//
// Deliver, in this order:
//   1. block if the board has no message library (no Messages tab imported)
//   2. copy the fixed guide PDF into the client's Networking folder (the same
//      folder logic the plan used: resolveFolder)
//   3. make sure the file opens for anyone with the link
//   4. file it in the client's library, visible, as "Cold Networking with SIGNAL"
//   5. History line, then the GoHighLevel note
//   6. email the client (last: it is the one step that cannot be undone)
//   7. fire networking_plan.generated + networking_plan.shared so the chain
//      tasks tick, and finish "Deliver campaign to client" in the client's plan
//
// Steps 2-4 are idempotent, keyed on the delivery row, so a failed Deliver is
// fixed by pressing it again. Once delivered_at is set, Deliver does nothing
// more and the only way to email again is Re-send.

import { readFileSync } from "node:fs"
import { join } from "node:path"
import { type SupabaseClient } from "@supabase/supabase-js"
import {
  DriveError,
  anyoneLinkPermission,
  createPdf,
  findByJobId,
  getFile,
  isSharingBlocked,
  isViewerOrHigher,
  shareAnyoneWithLink,
} from "@/lib/drive/client"
import { driveFileUrl } from "@/lib/drive/folderUrl"
import { resolveFolder } from "@/lib/networking-plan/job"
import { ghlConfig } from "@/lib/ghl/client"
import { addContactNote } from "@/lib/ghl/contacts"
import { autoResolveContact } from "@/lib/ghl/networkingPlanSync"
import { sendNetworkingCampaignDelivered } from "@/lib/email/sendNetworkingCampaignDelivered"
import { emitAndRun } from "@/lib/automation/run"
import { completeTaskNamed } from "@/lib/plan/service"
import { resolveBriefId } from "@/lib/briefs/resolve"
import { logCoachClientEvent } from "@/app/api/_lib/coachClientEvents"

export const GUIDE_TITLE = "Cold Networking with SIGNAL"
export const DELIVER_TASK = "Deliver campaign to client"
/** A client whose plan was copied before the rename still has this name on an open task. */
export const LEGACY_DELIVER_TASK = "Share plan with client"
export const NO_LIBRARY_MESSAGE =
  "This board has no message library yet. Import the client networking workbook with its Messages tab first, so the contacts open with their pre-written messages."
export const EMAIL_SUBJECT = "Your networking campaign is ready"

export type Delivery = {
  id: string
  coach_client_id: string
  client_profile_id: string
  delivered_by_id: string | null
  drive_file_id: string | null
  drive_file_url: string | null
  drive_permission_id: string | null
  document_id: string | null
  delivered_at: string | null
  client_email_sent_at: string | null
  client_email_sent_count: number
  client_email_to: string | null
  client_email_error: string | null
  ghl_error: string | null
  error: string | null
}

let guideBytes: Buffer | null = null
function guidePdf(): Buffer {
  guideBytes ??= readFileSync(join(process.cwd(), "docs", "networking-guide.pdf"))
  return guideBytes
}

/** How many library messages the client's board has. Zero blocks Deliver. */
export async function libraryMessageCount(supabase: SupabaseClient, clientProfileId: string): Promise<number> {
  const { count, error } = await supabase
    .from("network_message_library")
    .select("id", { count: "exact", head: true })
    .eq("client_profile_id", clientProfileId)
  if (error) throw new Error(`Could not read the message library: ${error.message}`)
  return count ?? 0
}

export async function getDelivery(supabase: SupabaseClient, coachClientId: string): Promise<Delivery | null> {
  const { data, error } = await supabase
    .from("networking_deliveries").select("*").eq("coach_client_id", coachClientId).maybeSingle()
  if (error) throw new Error(`Could not read the delivery: ${error.message}`)
  return (data as Delivery | null) ?? null
}

export type DeliverResult =
  | { ok: true; delivery: Delivery }
  | { ok: false; status: number; error: string; delivery?: Delivery | null }

export async function deliverCampaign(
  supabase: SupabaseClient,
  args: { coachClientId: string; clientProfileId: string; actorId: string; clientName: string },
): Promise<DeliverResult> {
  const existing = await getDelivery(supabase, args.coachClientId)
  if (existing?.delivered_at) return { ok: true, delivery: existing }

  if ((await libraryMessageCount(supabase, args.clientProfileId)) === 0) {
    return { ok: false, status: 409, error: NO_LIBRARY_MESSAGE, delivery: existing }
  }

  let row = existing
  if (!row) {
    const { data, error } = await supabase.from("networking_deliveries")
      .upsert({ coach_client_id: args.coachClientId, client_profile_id: args.clientProfileId },
        { onConflict: "coach_client_id", ignoreDuplicates: false })
      .select("*").single()
    if (error) throw new Error(`Could not start the delivery: ${error.message}`)
    row = data as Delivery
  }
  const id = row.id
  const patch = async (p: Record<string, unknown>): Promise<Delivery> => {
    const { data, error } = await supabase.from("networking_deliveries").update(p).eq("id", id).select("*").single()
    if (error) throw new Error(`Could not save the delivery: ${error.message}`)
    return data as Delivery
  }

  try {
    // ── 2. the guide, in the Networking folder ──
    const folder = await resolveFolder(supabase, args.coachClientId, args.clientName)
    if ("error" in folder) throw new Error(folder.error)

    let fileId = row.drive_file_id
    if (fileId) {
      const f = await getFile(fileId)
      if (!f || f.trashed) fileId = null
    }
    if (!fileId) {
      // A lost response to an earlier upload: the stamp finds it.
      fileId = (await findByJobId(folder.id, id))?.id ?? null
    }
    if (!fileId) {
      const f = await createPdf(folder.id, `${GUIDE_TITLE}.pdf`, guidePdf(), id)
      fileId = f.id
      row = await patch({ drive_file_id: f.id, drive_file_url: f.webViewLink ?? driveFileUrl(f.id), drive_permission_id: null })
    } else if (fileId !== row.drive_file_id) {
      row = await patch({ drive_file_id: fileId, drive_file_url: driveFileUrl(fileId), drive_permission_id: null })
    }

    // ── 3. link access, before the client can see the row ──
    if (!row.drive_permission_id) {
      let permissionId: string
      try {
        const p = await anyoneLinkPermission(fileId)
        permissionId = p && isViewerOrHigher(p.role) ? p.id : (await shareAnyoneWithLink(fileId)).permissionId
      } catch (e) {
        if (isSharingBlocked(e)) {
          throw new Error("Google Workspace does not allow link sharing for this Drive, so the guide cannot be shared this way.")
        }
        throw e
      }
      row = await patch({ drive_permission_id: permissionId })
    }

    // ── 4. the library row, visible ──
    if (!row.document_id) {
      const { data: doc, error: docErr } = await supabase.from("coach_client_documents").insert({
        coach_client_id: args.coachClientId,
        coach_profile_id: args.actorId,
        client_profile_id: args.clientProfileId,
        title: GUIDE_TITLE,
        url: row.drive_file_url,
        visible_to_client: true,
      }).select("id").single()
      if (docErr) throw new Error(`Could not file the guide in the library: ${docErr.message}`)
      row = await patch({ document_id: doc.id })
    } else {
      const { error: docErr } = await supabase.from("coach_client_documents")
        .update({ title: GUIDE_TITLE, url: row.drive_file_url, visible_to_client: true }).eq("id", row.document_id)
      if (docErr) throw new Error(`Could not show the guide to the client: ${docErr.message}`)
    }

    row = await patch({ delivered_at: new Date().toISOString(), delivered_by_id: args.actorId, error: null })
  } catch (e: any) {
    const message = e instanceof DriveError ? `Drive: ${e.message}` : (e?.message ?? String(e))
    await patch({ error: message }).catch(() => {})
    return { ok: false, status: 500, error: message, delivery: row }
  }

  // ── 5. the record. Never fails the delivery. ──
  await logCoachClientEvent({
    coachClientId: args.coachClientId,
    eventType: "networking_campaign_delivered",
    actorProfileId: args.actorId,
    context: { delivery_id: id },
  })
  row = await noteOnGhl(supabase, row)

  // ── 6. the email ──
  row = await emailClient(supabase, row, args.actorId)

  // ── 7. the tasks ──
  const briefId = await resolveBriefId(supabase, args.coachClientId, null).catch(() => null)
  for (const key of ["networking_plan.generated", "networking_plan.shared"] as const) {
    await emitAndRun(supabase, key, { brief_id: briefId ?? null, job_id: id, coach_client_id: args.coachClientId }, args.clientProfileId)
  }
  try {
    const done = await completeTaskNamed(supabase, { coachClientId: args.coachClientId, name: DELIVER_TASK, actor: args.actorId })
    if (!done) await completeTaskNamed(supabase, { coachClientId: args.coachClientId, name: LEGACY_DELIVER_TASK, actor: args.actorId })
  } catch (e) {
    console.error("[networking-delivery] finishing the deliver task failed:", e instanceof Error ? e.message : String(e))
  }

  return { ok: true, delivery: row }
}

/** The audit note on the client's GoHighLevel contact. Never throws. */
async function noteOnGhl(supabase: SupabaseClient, row: Delivery): Promise<Delivery> {
  const record = async (ghl_error: string | null) => {
    const { data } = await supabase.from("networking_deliveries").update({ ghl_error }).eq("id", row.id).select("*").single()
    return (data as Delivery | null) ?? row
  }
  try {
    const cfg = ghlConfig()
    const { data: cc } = await supabase.from("coach_clients")
      .select("ghl_contact_id, invited_email, client_profile_id").eq("id", row.coach_client_id).maybeSingle()
    let contactId: string | null = cc?.ghl_contact_id ?? null
    if (!contactId) {
      const { data: prof } = await supabase.from("client_profiles").select("email").eq("id", row.client_profile_id).maybeSingle()
      const found = await autoResolveContact({ loginEmail: prof?.email ?? null, invitedEmail: cc?.invited_email ?? null }, cfg)
      if (found.status !== "matched") return await record(`No GHL note: no single GHL contact matched this client (${found.status}).`)
      contactId = found.contactId
      await supabase.from("coach_clients").update({
        ghl_contact_id: found.contactId,
        ghl_contact_name: found.displayName,
        ghl_contact_source: "search",
        ghl_contact_resolved_at: new Date().toISOString(),
      }).eq("id", row.coach_client_id)
    }
    await addContactNote(contactId, `Networking campaign delivered from SIGNAL on ${new Date().toISOString().slice(0, 10)}`, cfg)
    return await record(null)
  } catch (e: any) {
    return await record(`GHL note failed: ${e?.message ?? e}`)
  }
}

/** Email the client. Used by Deliver (once) and Re-send. Never throws. */
export async function emailClient(supabase: SupabaseClient, row: Delivery, actor: string | null): Promise<Delivery> {
  const save = async (p: Record<string, unknown>) => {
    const { data } = await supabase.from("networking_deliveries").update(p).eq("id", row.id).select("*").single()
    return (data as Delivery | null) ?? row
  }
  const { data: cc } = await supabase.from("coach_clients").select("invited_email").eq("id", row.coach_client_id).maybeSingle()
  const { data: prof } = await supabase.from("client_profiles").select("email, name").eq("id", row.client_profile_id).maybeSingle()
  const to = prof?.email ?? cc?.invited_email ?? null
  if (!to) return save({ client_email_error: "No email address on this client, so nobody was told." })
  if (!row.drive_file_url) return save({ client_email_error: "The guide has no link yet." })

  const firstName = String(prof?.name ?? "").trim().split(/\s+/)[0] ?? ""
  const sent = await sendNetworkingCampaignDelivered({
    to, firstName, guideUrl: row.drive_file_url, coachClientId: row.coach_client_id, actor,
  })
  if (!sent.ok) return save({ client_email_error: sent.error })

  await logCoachClientEvent({
    coachClientId: row.coach_client_id,
    eventType: "client_email_sent",
    actorProfileId: null,
    context: { to: sent.to, subject: EMAIL_SUBJECT, delivery_id: row.id },
  })
  return save({
    client_email_sent_at: new Date().toISOString(),
    client_email_sent_count: (row.client_email_sent_count ?? 0) + 1,
    client_email_to: sent.to,
    client_email_error: null,
  })
}
