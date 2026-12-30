// lib/contactRequests/service.ts
//
// "Request a contact from my coach", end to end:
//
//   create   the client asks, from a job linked to a company on their board.
//            One open request per job; the LEAD coach is emailed; History
//            gets contact_requested.
//   notify   a coach, once a contact at that company is on the client's
//            board, emails the client a link to the contact. A suggested
//            message (a draft on the contact) is optional: the email says
//            which. History gets contact_request_fulfilled.
//   close    a coach closes an open request with no contact (none found, or
//            not needed). No email; History gets contact_request_closed.
//   list     per job or per company for the job page and the contact page;
//            across every client a coach can reach for the coach dashboard.
//
// The caller has already resolved WHO and FOR WHOM (lib/collab/scope.ts);
// every query here is still pinned to that client, so a request id or contact
// id from someone else's board finds nothing.

import type { SupabaseClient } from "@supabase/supabase-js"
import { logCoachClientEvent } from "@/app/api/_lib/coachClientEvents"
import { resolveDelegation } from "@/lib/collab/delegation"
import { isNetworkingOnly } from "@/app/_lib/applicationStatuses"
import { sendContactAddedToClient, sendContactRequestToCoach } from "@/lib/email/sendContactRequestEmails"

const UNIQUE_VIOLATION = "23505"

export type Outcome<T> = { ok: true; value: T } | { ok: false; status: 400 | 403 | 404 | 409 | 500; error: string }

export type ContactRequestRow = {
  id: string
  client_profile_id: string
  application_id: string
  company_id: string | null
  coach_client_id: string | null
  status: "requested" | "notified" | "closed"
  requested_at: string
  contact_id: string | null
  message_action_id: string | null
  notified_at: string | null
  notified_by: string | null
  closed_at: string | null
  closed_by: string | null
}

const COLS =
  "id, client_profile_id, application_id, company_id, coach_client_id, status, requested_at, contact_id, message_action_id, notified_at, notified_by, closed_at, closed_by"

/**
 * The client's lead coach: the active, full-access relationship accepted
 * first. Same rule as wb_lead_coach_link() in 20261026_networking_workbooks.sql.
 */
export async function leadCoachLink(
  db: SupabaseClient,
  clientId: string,
): Promise<{ id: string; coach_profile_id: string } | null> {
  const { data, error } = await db
    .from("coach_clients")
    .select("id, coach_profile_id, accepted_at, invited_at")
    .eq("client_profile_id", clientId)
    .eq("status", "active")
    .eq("access_level", "full")
  if (error) throw new Error(`Coach lookup failed: ${error.message}`)
  const ts = (v: string | null) => (v ? Date.parse(v) : Number.POSITIVE_INFINITY)
  const lead = [...(data ?? [])].sort((a, b) =>
    ts(a.accepted_at) - ts(b.accepted_at) || ts(a.invited_at) - ts(b.invited_at) || String(a.id).localeCompare(String(b.id)),
  )[0]
  return lead ? { id: String(lead.id), coach_profile_id: String(lead.coach_profile_id) } : null
}

async function profileOf(db: SupabaseClient, id: string | null) {
  if (!id) return null
  const { data } = await db.from("client_profiles").select("id, name, email").eq("id", id).maybeSingle()
  return data as { id: string; name: string | null; email: string | null } | null
}

function displayName(p: { name: string | null; email: string | null } | null, fallback: string): string {
  return String(p?.name ?? "").replace(/^\s*coach\s*:\s*/i, "").trim() || p?.email || fallback
}

export function boardUrl(appUrl: string, clientId: string, companyId: string | null): string {
  const p = new URLSearchParams({ client_profile_id: clientId })
  if (companyId) p.set("company_id", companyId)
  return `${appUrl}/dashboard/network?${p.toString()}`
}

// ── create ──────────────────────────────────────────────────────────────────

export async function createContactRequest(
  db: SupabaseClient,
  args: { clientId: string; applicationId: string; appUrl: string },
): Promise<Outcome<{ request: ContactRequestRow; already: boolean; emailed: boolean; emailError?: string }>> {
  const applicationId = String(args.applicationId || "").trim()
  if (!applicationId) return { ok: false, status: 400, error: "application_id is required" }

  const { data: app, error: appErr } = await db
    .from("signal_applications")
    .select("id, profile_id, job_title, company_name, company_id, application_status")
    .eq("id", applicationId)
    .maybeSingle()
  if (appErr) return { ok: false, status: 500, error: `Application lookup failed: ${appErr.message}` }
  if (!app) return { ok: false, status: 404, error: "Application not found" }
  if (app.profile_id !== args.clientId) return { ok: false, status: 403, error: "Not authorized" }
  if (!app.company_id) return { ok: false, status: 400, error: "Link this job to a company on your board first." }

  const lead = await leadCoachLink(db, args.clientId)
  if (!lead) return { ok: false, status: 409, error: "You don't have a coach on SIGNAL yet." }

  const { data: made, error: insErr } = await db
    .from("contact_requests")
    .insert({
      client_profile_id: args.clientId,
      application_id: applicationId,
      company_id: app.company_id,
      coach_client_id: lead.id,
    })
    .select(COLS)
    .single()

  if (insErr) {
    // Already asked for this job: the open request is the answer, and the
    // coach is not emailed twice.
    if ((insErr as { code?: string }).code === UNIQUE_VIOLATION) {
      const { data: open } = await db
        .from("contact_requests").select(COLS)
        .eq("application_id", applicationId).eq("status", "requested").maybeSingle()
      if (open) return { ok: true, value: { request: open as ContactRequestRow, already: true, emailed: false } }
    }
    return { ok: false, status: 500, error: `Request failed: ${insErr.message}` }
  }
  const request = made as ContactRequestRow

  const [{ data: co }, client, coach] = await Promise.all([
    db.from("network_companies").select("name").eq("id", app.company_id).maybeSingle(),
    profileOf(db, args.clientId),
    profileOf(db, lead.coach_profile_id),
  ])
  const company = String(co?.name ?? app.company_name ?? "").trim() || "the company"
  const jobTitle = String(app.job_title ?? "").trim() || "a job"
  const clientName = displayName(client, "Your client")

  await logCoachClientEvent({
    coachClientId: lead.id,
    eventType: "contact_requested",
    actorProfileId: args.clientId,
    context: { request_id: request.id, title: jobTitle, company, coach: displayName(coach, "") || null },
  })

  // The request stands even if the email does not go: it is on the coach
  // dashboard either way, and the caller is told the email failed.
  let emailed = false
  let emailError: string | undefined
  if (!coach?.email) {
    emailError = "The coach has no email address."
  } else {
    const r = await sendContactRequestToCoach({
      to: coach.email,
      coachName: coach.name,
      clientName,
      clientEmail: client?.email ?? null,
      jobTitle,
      company,
      boardUrl: boardUrl(args.appUrl, args.clientId, app.company_id),
      notApplied: isNetworkingOnly(app.application_status),
    })
    emailed = r.ok
    if (!r.ok) emailError = r.error
  }
  if (emailError) console.warn("[contact-requests] coach email not sent:", emailError)

  return { ok: true, value: { request, already: false, emailed, emailError } }
}

// ── read, for one client ────────────────────────────────────────────────────

export type ContactRequestView = ContactRequestRow & {
  job_title: string | null
  company_name: string | null
  coach_name: string | null
  contact_name: string | null
  /** Who closed it, when status is closed. */
  closed_by_name: string | null
  /** The job is Networking only NOW. Read live, so moving it to Applied clears it. */
  not_applied: boolean
}

async function decorate(db: SupabaseClient, rows: ContactRequestRow[]): Promise<ContactRequestView[]> {
  if (!rows.length) return []
  const appIds = [...new Set(rows.map((r) => r.application_id))]
  const coIds = [...new Set(rows.map((r) => r.company_id).filter(Boolean))] as string[]
  const linkIds = [...new Set(rows.map((r) => r.coach_client_id).filter(Boolean))] as string[]
  const contactIds = [...new Set(rows.map((r) => r.contact_id).filter(Boolean))] as string[]

  const [apps, cos, links, contacts] = await Promise.all([
    db.from("signal_applications").select("id, job_title, company_name, application_status").in("id", appIds),
    coIds.length ? db.from("network_companies").select("id, name").in("id", coIds) : Promise.resolve({ data: [] as any[] }),
    linkIds.length ? db.from("coach_clients").select("id, coach_profile_id").in("id", linkIds) : Promise.resolve({ data: [] as any[] }),
    contactIds.length ? db.from("network_contacts").select("id, first_name, last_name").in("id", contactIds) : Promise.resolve({ data: [] as any[] }),
  ])
  const coachIds = [...new Set([
    ...(links.data ?? []).map((l: any) => l.coach_profile_id),
    ...rows.map((r) => r.closed_by).filter(Boolean),
  ])] as string[]
  const { data: coaches } = coachIds.length
    ? await db.from("client_profiles").select("id, name, email").in("id", coachIds)
    : { data: [] as any[] }

  const appOf = new Map((apps.data ?? []).map((a: any) => [a.id, a]))
  const coOf = new Map((cos.data ?? []).map((c: any) => [c.id, c.name]))
  const coachOfLink = new Map((links.data ?? []).map((l: any) => [l.id, l.coach_profile_id]))
  const coachName = new Map((coaches ?? []).map((c: any) => [c.id, displayName(c, "")]))
  const contactName = new Map((contacts.data ?? []).map((c: any) => [c.id, `${c.first_name ?? ""} ${c.last_name ?? ""}`.trim()]))

  return rows.map((r) => {
    const app = appOf.get(r.application_id)
    return {
      ...r,
      job_title: app?.job_title ?? null,
      company_name: (r.company_id && coOf.get(r.company_id)) || app?.company_name || null,
      coach_name: (r.coach_client_id && coachName.get(coachOfLink.get(r.coach_client_id))) || null,
      contact_name: (r.contact_id && contactName.get(r.contact_id)) || null,
      closed_by_name: (r.closed_by && coachName.get(r.closed_by)) || null,
      not_applied: isNetworkingOnly(app?.application_status),
    }
  })
}

/** Requests on one client's board, by job or by company. Newest first. */
export async function listForClient(
  db: SupabaseClient,
  args: { clientId: string; applicationId?: string | null; companyId?: string | null },
): Promise<{ requests: ContactRequestView[]; hasCoach: boolean; coachName: string | null }> {
  let q = db.from("contact_requests").select(COLS).eq("client_profile_id", args.clientId)
  if (args.applicationId) q = q.eq("application_id", args.applicationId)
  if (args.companyId) q = q.eq("company_id", args.companyId)
  const { data, error } = await q.order("requested_at", { ascending: false })
  if (error) throw new Error(`Request lookup failed: ${error.message}`)

  const lead = await leadCoachLink(db, args.clientId)
  const coach = lead ? await profileOf(db, lead.coach_profile_id) : null
  return {
    requests: await decorate(db, (data ?? []) as ContactRequestRow[]),
    hasCoach: !!lead,
    coachName: coach ? displayName(coach, "") || null : null,
  }
}

// ── read, for the coach dashboard ───────────────────────────────────────────

export type CoachRequestView = ContactRequestView & { client_name: string }

/** Every request for every client this coach (or a coach they delegate for) can reach. */
export async function listForCoach(db: SupabaseClient, actorId: string): Promise<CoachRequestView[]> {
  const { actingIds } = await resolveDelegation(db, actorId)
  const { data: links, error: linkErr } = await db
    .from("coach_clients")
    .select("client_profile_id")
    .eq("status", "active")
    .in("coach_profile_id", actingIds)
  if (linkErr) throw new Error(linkErr.message)
  const clientIds = [...new Set((links ?? []).map((l: any) => l.client_profile_id).filter(Boolean))] as string[]
  if (!clientIds.length) return []

  const { data, error } = await db
    .from("contact_requests").select(COLS)
    .in("client_profile_id", clientIds)
    .order("requested_at", { ascending: false })
    .limit(200)
  if (error) throw new Error(`Request lookup failed: ${error.message}`)
  const rows = await decorate(db, (data ?? []) as ContactRequestRow[])

  const { data: people } = await db.from("client_profiles").select("id, name, email").in("id", clientIds)
  const nameOf = new Map((people ?? []).map((p: any) => [p.id, displayName(p, "Unnamed")]))
  return rows.map((r) => ({ ...r, client_name: nameOf.get(r.client_profile_id) ?? "Unnamed" }))
}

// ── notify ──────────────────────────────────────────────────────────────────

export async function notifyContactRequest(
  db: SupabaseClient,
  args: { requestId: string; clientId: string; contactId: string; actorId: string; appUrl: string },
): Promise<Outcome<{ request: ContactRequestRow; emailedTo: string }>> {
  const requestId = String(args.requestId || "").trim()
  const contactId = String(args.contactId || "").trim()
  if (!requestId || !contactId) return { ok: false, status: 400, error: "request and contact_id are required" }

  const { data: req, error: reqErr } = await db
    .from("contact_requests").select(COLS)
    .eq("id", requestId).eq("client_profile_id", args.clientId).maybeSingle()
  if (reqErr) return { ok: false, status: 500, error: `Request lookup failed: ${reqErr.message}` }
  if (!req) return { ok: false, status: 404, error: "Request not found" }
  if (req.status !== "requested") return { ok: false, status: 409, error: "The client has already been notified." }

  const { data: contact, error: cErr } = await db
    .from("network_contacts")
    .select("id, client_profile_id, company_id, first_name, last_name")
    .eq("id", contactId).eq("client_profile_id", args.clientId).maybeSingle()
  if (cErr) return { ok: false, status: 500, error: `Contact lookup failed: ${cErr.message}` }
  if (!contact) return { ok: false, status: 404, error: "Contact not found" }
  if (req.company_id && contact.company_id !== req.company_id) {
    return { ok: false, status: 400, error: "That contact is not at the requested company." }
  }

  // The suggested message, if there is one: the newest draft with a body.
  // Optional: without one the email asks the client to write their own.
  const { data: draft, error: dErr } = await db
    .from("network_actions")
    .select("id")
    .eq("contact_id", contactId).eq("status", "draft").not("body", "is", null)
    .order("created_at", { ascending: false }).limit(1).maybeSingle()
  if (dErr) return { ok: false, status: 500, error: `Message lookup failed: ${dErr.message}` }

  const [{ data: app }, { data: co }, client, coach] = await Promise.all([
    db.from("signal_applications").select("job_title, company_name, application_status").eq("id", req.application_id).maybeSingle(),
    req.company_id
      ? db.from("network_companies").select("name").eq("id", req.company_id).maybeSingle()
      : Promise.resolve({ data: null as any }),
    profileOf(db, args.clientId),
    profileOf(db, args.actorId),
  ])
  if (!client?.email) return { ok: false, status: 409, error: "This client has no email address." }

  // CLAIM FIRST, so two coaches pressing at once send one email: only the
  // update that still finds status = 'requested' goes on to send.
  const now = new Date().toISOString()
  const { data: claimed, error: uErr } = await db
    .from("contact_requests")
    .update({ status: "notified", contact_id: contactId, message_action_id: draft?.id ?? null, notified_at: now, notified_by: args.actorId })
    .eq("id", requestId).eq("status", "requested")
    .select(COLS)
  if (uErr) return { ok: false, status: 500, error: `Update failed: ${uErr.message}` }
  if (!claimed?.length) return { ok: false, status: 409, error: "The client has already been notified." }

  const company = String(co?.name ?? app?.company_name ?? "").trim() || "the company"
  const jobTitle = String(app?.job_title ?? "").trim() || "your application"
  const contactName = `${contact.first_name ?? ""} ${contact.last_name ?? ""}`.trim() || "your new contact"

  const sent = await sendContactAddedToClient({
    to: client.email,
    clientName: client.name,
    coachName: coach?.name ?? null,
    jobTitle,
    company,
    contactName,
    hasMessage: !!draft,
    notApplied: isNetworkingOnly(app?.application_status),
    // Straight to the contact. A signed-out client signs in on that page
    // and is brought back to it (lib/auth/returnAfterSignIn.ts).
    contactUrl: `${args.appUrl}/dashboard/network/contacts/${encodeURIComponent(contactId)}`,
    coachClientId: req.coach_client_id,
    actor: args.actorId,
  })
  if (!sent.ok) {
    // Undo the claim so the button works again; the client heard nothing.
    await db.from("contact_requests")
      .update({ status: "requested", contact_id: null, message_action_id: null, notified_at: null, notified_by: null })
      .eq("id", requestId)
    return { ok: false, status: 500, error: `The email did not send: ${sent.error}` }
  }

  if (req.coach_client_id) {
    await logCoachClientEvent({
      coachClientId: req.coach_client_id,
      eventType: "contact_request_fulfilled",
      actorProfileId: args.actorId,
      context: { request_id: requestId, title: jobTitle, company, contact: contactName, emailed_to: client.email, with_message: !!draft },
    })
  }

  return { ok: true, value: { request: claimed[0] as ContactRequestRow, emailedTo: sent.to } }
}

// ── close ───────────────────────────────────────────────────────────────────

/** Close an open request without a contact. No email to the client. */
export async function closeContactRequest(
  db: SupabaseClient,
  args: { requestId: string; clientId: string; actorId: string },
): Promise<Outcome<{ request: ContactRequestRow }>> {
  const requestId = String(args.requestId || "").trim()
  if (!requestId) return { ok: false, status: 400, error: "request is required" }

  const { data: req, error: reqErr } = await db
    .from("contact_requests").select(COLS)
    .eq("id", requestId).eq("client_profile_id", args.clientId).maybeSingle()
  if (reqErr) return { ok: false, status: 500, error: `Request lookup failed: ${reqErr.message}` }
  if (!req) return { ok: false, status: 404, error: "Request not found" }
  if (req.status !== "requested") return { ok: false, status: 409, error: "This request is no longer open." }

  // Conditional on still being open, so a close racing a notify cannot undo it.
  const { data: closed, error: uErr } = await db
    .from("contact_requests")
    .update({ status: "closed", closed_at: new Date().toISOString(), closed_by: args.actorId })
    .eq("id", requestId).eq("status", "requested")
    .select(COLS)
  if (uErr) return { ok: false, status: 500, error: `Update failed: ${uErr.message}` }
  if (!closed?.length) return { ok: false, status: 409, error: "This request is no longer open." }

  if (req.coach_client_id) {
    const [{ data: app }, { data: co }] = await Promise.all([
      db.from("signal_applications").select("job_title, company_name").eq("id", req.application_id).maybeSingle(),
      req.company_id
        ? db.from("network_companies").select("name").eq("id", req.company_id).maybeSingle()
        : Promise.resolve({ data: null as any }),
    ])
    await logCoachClientEvent({
      coachClientId: req.coach_client_id,
      eventType: "contact_request_closed",
      actorProfileId: args.actorId,
      context: {
        request_id: requestId,
        title: String(app?.job_title ?? "").trim() || null,
        company: String(co?.name ?? app?.company_name ?? "").trim() || null,
      },
    })
  }

  return { ok: true, value: { request: closed[0] as ContactRequestRow } }
}
