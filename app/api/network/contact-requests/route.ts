// app/api/network/contact-requests/route.ts
//
// "Request a contact from my coach". Logic in lib/contactRequests/service.ts.
//
//   GET  ?application_id=  or  ?company_id=   requests on this board, newest
//        first, plus whether the client has a coach to ask. The client, or a
//        coach with view access (?client_profile_id=).
//   POST { application_id }                   the client asks. The CLIENT only:
//        a coach on the board has nobody to ask but themselves.

import { type NextRequest } from "next/server"
import { getSupabaseAdmin } from "@/lib/collab/identity"
import { ForbiddenError, resolveRequestScope } from "@/lib/collab/scope"
import { getAppUrl } from "@/lib/urls"
import { createContactRequest, listForClient } from "@/lib/contactRequests/service"
import { corsOptionsResponse, withCorsJson } from "../../_lib/cors"
import { routeError } from "../../_lib/routeError"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function GET(req: NextRequest) {
  try {
    const db = getSupabaseAdmin()
    const scope = await resolveRequestScope(req, db, { require: "read" })
    const sp = new URL(req.url).searchParams
    const applicationId = (sp.get("application_id") || "").trim() || null
    const companyId = (sp.get("company_id") || "").trim() || null
    if (!applicationId && !companyId) {
      return withCorsJson(req, { ok: false, error: "application_id or company_id is required" }, 400)
    }
    const r = await listForClient(db, { clientId: scope.subjectId, applicationId, companyId })
    return withCorsJson(req, { ok: true, requests: r.requests, has_coach: r.hasCoach, coach_name: r.coachName })
  } catch (err: any) {
    return routeError(req, err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== "object") {
      return withCorsJson(req, { ok: false, error: "Invalid JSON body" }, 400)
    }
    const db = getSupabaseAdmin()
    const scope = await resolveRequestScope(req, db, { require: "write" })
    if (scope.actorRole !== "self") throw new ForbiddenError("Only the client can request a contact.")

    const out = await createContactRequest(db, {
      clientId: scope.subjectId,
      applicationId: String(body.application_id ?? ""),
      appUrl: getAppUrl(req),
    })
    if (!out.ok) return withCorsJson(req, { ok: false, error: out.error }, out.status)
    return withCorsJson(req, {
      ok: true,
      request: out.value.request,
      already: out.value.already,
      emailed: out.value.emailed,
    })
  } catch (err: any) {
    return routeError(req, err)
  }
}
