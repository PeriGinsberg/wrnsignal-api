// app/api/network/deliver/route.ts
// GET: where this client's networking delivery is up to (library size, and
// the delivery if there is one). POST: Deliver campaign. See
// lib/networking-delivery/deliver.ts.
//
// Coach only, with full access, on a client they actively coach. The board is
// the branded subjectId from resolveRequestScope, never a raw id.

import { type NextRequest } from "next/server"
import { corsOptionsResponse, withCorsJson } from "../../_lib/cors"
import { errorStatus } from "../../_lib/routeError"
import { getSupabaseAdmin } from "@/lib/collab/identity"
import { resolveRequestScope } from "@/lib/collab/scope"
import { resolveDelegation } from "@/lib/collab/delegation"
import { loadSubjectName } from "@/lib/network-tracker/import-load"
import { deliverCampaign, getDelivery, libraryMessageCount } from "@/lib/networking-delivery/deliver"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

const COACH_ONLY = "A networking campaign is delivered by a coach to a client."

export async function OPTIONS(req: NextRequest) { return corsOptionsResponse(req.headers.get("origin")) }

async function relationship(req: NextRequest, require: "read" | "write") {
  const supabase = getSupabaseAdmin()
  const scope = await resolveRequestScope(req, supabase, { require })
  if (scope.actorRole !== "coach") return { supabase, scope, rel: null }
  const { data: rel } = await supabase
    .from("coach_clients").select("id")
    .in("coach_profile_id", (await resolveDelegation(supabase, scope.actorId)).actingIds)
    .eq("client_profile_id", scope.subjectId)
    .eq("status", "active").maybeSingle()
  return { supabase, scope, rel: (rel as { id: string } | null) ?? null }
}

function fail(req: NextRequest, err: any, tag: string) {
  const msg = err?.message || String(err)
  console.error(tag, err?.stack || msg)
  const status = errorStatus(err)
  if (status === 401) return withCorsJson(req, { ok: false, error: "Please sign in again." }, 401)
  if (status === 403) return withCorsJson(req, { ok: false, error: "You do not have access to that client's board." }, 403)
  return withCorsJson(req, { ok: false, error: msg }, 500)
}

export async function GET(req: NextRequest) {
  try {
    const { supabase, scope, rel } = await relationship(req, "read")
    if (!rel) return withCorsJson(req, { ok: false, error: COACH_ONLY }, 403)
    const [messages, delivery] = await Promise.all([
      libraryMessageCount(supabase, String(scope.subjectId)),
      getDelivery(supabase, rel.id),
    ])
    return withCorsJson(req, { ok: true, messages, delivery }, 200)
  } catch (err: any) {
    return fail(req, err, "[network/deliver GET]")
  }
}

export async function POST(req: NextRequest) {
  try {
    const { supabase, scope, rel } = await relationship(req, "write")
    if (!rel) return withCorsJson(req, { ok: false, error: COACH_ONLY }, 403)
    const clientName = (await loadSubjectName(supabase, scope.subjectId)) ?? "Client"
    const r = await deliverCampaign(supabase, {
      coachClientId: rel.id,
      clientProfileId: String(scope.subjectId),
      actorId: scope.actorId,
      clientName,
    })
    if (!r.ok) return withCorsJson(req, { ok: false, error: r.error, delivery: r.delivery ?? null }, r.status)
    return withCorsJson(req, { ok: true, delivery: r.delivery }, 200)
  } catch (err: any) {
    return fail(req, err, "[network/deliver POST]")
  }
}
