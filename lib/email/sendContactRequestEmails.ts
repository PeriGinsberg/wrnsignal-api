// lib/email/sendContactRequestEmails.ts
//
// The two emails behind "Request a contact from my coach":
//
//   contact-request   to the client's LEAD coach when the client asks.
//                     Coach-facing: internal stream, no signature, Reply-To
//                     the client so a reply reaches them. Copied to
//                     CONTACT_REQUEST_CC_EMAIL.
//   contact-added     to the client when a coach presses Notify client.
//                     Client-facing: signal-client layout, so the signature,
//                     the coach's blind copy and the Communications log all
//                     apply (sendToClient).
//
// Both templates are pushed by tests/email/sync-contact-request-templates.ts.

import { resolveCc } from "./cc"
import { sendToClient, sendToCoach } from "./send"

export const CONTACT_REQUEST_TEMPLATE = "contact-request"
export const CONTACT_ADDED_TEMPLATE = "contact-added"

export function firstNameOf(name: string | null | undefined, fallback: string): string {
  const cleaned = String(name ?? "").replace(/^\s*coach\s*:\s*/i, "").trim()
  const given = cleaned.includes(",") ? cleaned.slice(cleaned.indexOf(",") + 1) : cleaned
  return given.trim().split(/\s+/)[0] || fallback
}

/**
 * Who is copied on every contact request: CONTACT_REQUEST_CC_EMAIL, one address
 * or several, comma-separated. Unset means nobody. A mistyped setting is
 * skipped with a warning, so it can never stop the request reaching the coach.
 */
function contactRequestCc(to: string): string | null {
  const r = resolveCc({ ccParent: false, cc: process.env.CONTACT_REQUEST_CC_EMAIL ?? "", parentEmail: null, to })
  if (r.ok) return r.cc
  console.warn("[contact-requests] CONTACT_REQUEST_CC_EMAIL ignored:", r.error)
  return null
}

export async function sendContactRequestToCoach(args: {
  to: string
  coachName: string | null
  clientName: string
  clientEmail: string | null
  jobTitle: string
  company: string
  boardUrl: string
  /** Networking only: the email says they have NOT applied. */
  notApplied: boolean
}): Promise<{ ok: true; to: string } | { ok: false; error: string }> {
  const r = await sendToCoach({
    to: args.to,
    templateAlias: CONTACT_REQUEST_TEMPLATE,
    replyTo: args.clientEmail,
    cc: contactRequestCc(args.to),
    model: {
      coach_first_name: firstNameOf(args.coachName, "there"),
      client_name: args.clientName,
      client_first_name: firstNameOf(args.clientName, "your client"),
      job_title: args.jobTitle,
      company: args.company,
      board_url: args.boardUrl,
      not_applied: args.notApplied,
    },
  })
  return r.ok ? { ok: true, to: r.to } : { ok: false, error: r.error }
}

export async function sendContactAddedToClient(args: {
  to: string
  clientName: string | null
  coachName: string | null
  jobTitle: string
  company: string
  contactName: string
  /** A suggested message is saved on the contact; the email says which. */
  hasMessage: boolean
  contactUrl: string
  /** Networking only: the email must not call the job an application. */
  notApplied: boolean
  coachClientId: string | null
  actor: string | null
}): Promise<{ ok: true; to: string } | { ok: false; error: string }> {
  const r = await sendToClient({
    to: args.to,
    templateAlias: CONTACT_ADDED_TEMPLATE,
    log: { type: "contact_added", coachClientId: args.coachClientId, actor: args.actor },
    model: {
      first_name: firstNameOf(args.clientName, "there"),
      coach_name: firstNameOf(args.coachName, "Your coach"),
      job_title: args.jobTitle,
      company: args.company,
      contact_name: args.contactName,
      contact_url: args.contactUrl,
      has_message: args.hasMessage,
      not_applied: args.notApplied,
    },
  })
  return r.ok ? { ok: true, to: r.to } : { ok: false, error: r.error }
}
