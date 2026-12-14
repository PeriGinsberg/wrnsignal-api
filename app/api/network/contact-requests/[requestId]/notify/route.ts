// app/api/network/contact-requests/[requestId]/notify/route.ts
//
// Notify client: a coach with FULL access to the client (?client_profile_id=)
// closes a contact request once a contact at the requested company and a
// suggested message (a draft on that contact) are on the client's board.
// Emails the client a link to the contact. Logic in
// lib/contactRequests/service.ts.
//
//   POST { contact_id }

import { type NextRequest } from "next/server"
import { getSupabaseAdmin } from "@/lib/collab/identity"
import { ForbiddenError, resolveRequestScope } from "@/lib/collab/scope"
import { getAppUrl } from "@/lib/urls"
import { notifyContactRequest } from "@/lib/contactRequests/service"
import { corsOptionsResponse, withCorsJson } from "../../../../_lib/cors"
import { routeError } from "../../../../_lib/routeError"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ requestId: string }> }) {
  try {
    const { requestId } = await ctx.params
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== "object") {
      return withCorsJson(req, { ok: false, error: "Invalid JSON body" }, 400)
    }
    const db = getSupabaseAdmin()
    const scope = await resolveRequestScope(req, db, { require: "write" })
    if (scope.actorRole !== "coach") throw new ForbiddenError("Only a coach can notify the client.")

    const out = await notifyContactRequest(db, {
      requestId,
      clientId: scope.subjectId,
      contactId: String(body.contact_id ?? ""),
      actorId: scope.actorId,
      appUrl: getAppUrl(req),
    })
    if (!out.ok) return withCorsJson(req, { ok: false, error: out.error }, out.status)
    return withCorsJson(req, { ok: true, request: out.value.request, emailed_to: out.value.emailedTo })
  } catch (err: any) {
    return routeError(req, err)
  }
}
