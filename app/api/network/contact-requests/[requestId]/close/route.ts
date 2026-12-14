// app/api/network/contact-requests/[requestId]/close/route.ts
//
// Close: a coach with FULL access to the client (?client_profile_id=) closes
// an open contact request without a contact (none found, or no longer
// needed). No email to the client. Logic in lib/contactRequests/service.ts.
//
//   POST {}

import { type NextRequest } from "next/server"
import { getSupabaseAdmin } from "@/lib/collab/identity"
import { ForbiddenError, resolveRequestScope } from "@/lib/collab/scope"
import { closeContactRequest } from "@/lib/contactRequests/service"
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
    const db = getSupabaseAdmin()
    const scope = await resolveRequestScope(req, db, { require: "write" })
    if (scope.actorRole !== "coach") throw new ForbiddenError("Only a coach can close a request.")

    const out = await closeContactRequest(db, { requestId, clientId: scope.subjectId, actorId: scope.actorId })
    if (!out.ok) return withCorsJson(req, { ok: false, error: out.error }, out.status)
    return withCorsJson(req, { ok: true, request: out.value.request })
  } catch (err: any) {
    return routeError(req, err)
  }
}
