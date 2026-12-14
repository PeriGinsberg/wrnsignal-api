// app/api/coach/contact-requests/route.ts
//
// The coach dashboard's Contact requests list: every request for every client
// this coach, or a coach they delegate for, can reach. Newest first, capped at
// 200. Logic in lib/contactRequests/service.ts.

import { type NextRequest } from "next/server"
import { getSupabaseAdmin } from "@/lib/collab/identity"
import { ForbiddenError, resolveActor } from "@/lib/collab/scope"
import { listForCoach } from "@/lib/contactRequests/service"
import { corsOptionsResponse, withCorsJson } from "../../_lib/cors"
import { routeError } from "../../_lib/routeError"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function GET(req: NextRequest) {
  try {
    const actor = await resolveActor(req)
    if (!actor.isCoach) throw new ForbiddenError("Forbidden")
    const requests = await listForCoach(getSupabaseAdmin(), actor.actorId)
    return withCorsJson(req, { ok: true, requests })
  } catch (err: any) {
    return routeError(req, err)
  }
}
