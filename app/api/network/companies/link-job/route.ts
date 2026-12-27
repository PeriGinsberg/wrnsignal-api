// app/api/network/companies/link-job/route.ts
//
// POST { application_id, choice? }: link a job to its company on the
// networking board, by the job's own company name. Logic and rules in
// lib/network-tracker/link-job.ts. Called by /dashboard/network/job/[id],
// which is where the JobFit bar's Networking stop lands.
//
// The client, or a coach on their board (?client_profile_id=). Read access is
// enough to open a job that is already linked; linking one needs full access.

import { type NextRequest } from "next/server"
import { getSupabaseAdmin } from "@/lib/collab/identity"
import { createdBy, resolveRequestScope } from "@/lib/collab/scope"
import { linkJobToCompany } from "@/lib/network-tracker/link-job"
import { corsOptionsResponse, withCorsJson } from "../../../_lib/cors"
import { routeError } from "../../../_lib/routeError"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function OPTIONS(req: NextRequest) {
  return corsOptionsResponse(req.headers.get("origin"))
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null)
    if (!body || typeof body !== "object") {
      return withCorsJson(req, { ok: false, error: "Invalid JSON body" }, 400)
    }
    const db = getSupabaseAdmin()
    const scope = await resolveRequestScope(req, db, { require: "read" })
    const out = await linkJobToCompany(db, scope.subjectId, {
      applicationId: String(body.application_id ?? ""),
      choice: typeof body.choice === "string" ? body.choice : null,
      canWrite: scope.accessLevel === "owner" || scope.accessLevel === "full",
      createdBy: createdBy(scope),
    })
    if (!out.ok) return withCorsJson(req, { ok: false, error: out.error }, out.status)
    return withCorsJson(req, { ok: true, ...out.value })
  } catch (err: any) {
    return routeError(req, err)
  }
}
