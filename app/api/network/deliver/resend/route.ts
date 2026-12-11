// app/api/network/deliver/resend/route.ts
// "Re-send email": the only way a client is emailed about a delivery twice.

import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../../_lib/cors"
import { errorStatus } from "../../../_lib/routeError"
import { getSupabaseAdmin } from "@/lib/collab/identity"
import { resolveRequestScope } from "@/lib/collab/scope"
import { resolveDelegation } from "@/lib/collab/delegation"
import { emailClient, getDelivery } from "@/lib/networking-delivery/deliver"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function OPTIONS(req: NextRequest) { return corsOptionsResponse(req.headers.get("origin")) }

export async function POST(req: NextRequest) {
  try {
    const supabase = getSupabaseAdmin()
    const scope = await resolveRequestScope(req, supabase, { require: "write" })
    if (scope.actorRole !== "coach") {
      return withCorsJson(req, { ok: false, error: "A networking campaign is delivered by a coach to a client." }, 403)
    }
    const { data: rel } = await supabase
      .from("coach_clients").select("id")
      .in("coach_profile_id", (await resolveDelegation(supabase, scope.actorId)).actingIds)
      .eq("client_profile_id", scope.subjectId)
      .eq("status", "active").maybeSingle()
    if (!rel) return withCorsJson(req, { ok: false, error: "You do not coach this client." }, 403)

    const delivery = await getDelivery(supabase, rel.id)
    if (!delivery?.delivered_at) return withCorsJson(req, { ok: false, error: "This campaign has not been delivered yet." }, 409)

    const after = await emailClient(supabase, delivery, scope.actorId)
    if ((after.client_email_sent_count ?? 0) <= (delivery.client_email_sent_count ?? 0)) {
      return withCorsJson(req, { ok: false, error: after.client_email_error ?? "The email was not sent.", delivery: after }, 502)
    }
    return withCorsJson(req, { ok: true, delivery: after }, 200)
  } catch (err: any) {
    const msg = err?.message || String(err)
    console.error("[network/deliver/resend]", err?.stack || msg)
    const status = errorStatus(err)
    if (status === 401) return withCorsJson(req, { ok: false, error: "Please sign in again." }, 401)
    if (status === 403) return withCorsJson(req, { ok: false, error: "You do not have full access to that client's board." }, 403)
    return withCorsJson(req, { ok: false, error: msg }, 500)
  }
}
