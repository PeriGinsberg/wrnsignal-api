// lib/network-tracker/networking-only.ts
//
// A job moved to "Networking only, not applying" needs its company on the
// Networking board, because that is where the client will work it and where
// "Request a contact from my coach" lives. Called by both status writers (the
// client's PUT and the coach's PATCH), on the move INTO the status only.
//
// Same rules as the JobFit bar's Networking stop (link-job.ts): same name or a
// saved alias links, a look-alike is a question for a person, anything else is
// created and linked. Never guesses.
//
// The status has already been saved by the time this runs, so a failed link is
// a warning, not an error: the job page still offers to link the company.

import type { SupabaseClient } from "@supabase/supabase-js"
import { NETWORKING_ONLY } from "../../app/_lib/applicationStatuses"
import { linkJobToCompany, type LinkJobResult } from "./link-job"

export async function linkIfNetworkingOnly(
  supabase: SupabaseClient,
  args: {
    profileId: string
    applicationId: string
    fromStatus: string | null
    toStatus: string | null
    createdBy: { created_by_role: "client" | "coach"; created_by_id: string }
  },
): Promise<LinkJobResult | null> {
  if (args.toStatus !== NETWORKING_ONLY || args.fromStatus === NETWORKING_ONLY) return null
  try {
    const out = await linkJobToCompany(supabase, args.profileId, {
      applicationId: args.applicationId,
      canWrite: true,
      createdBy: args.createdBy,
    })
    if (out.ok) return out.value
    console.warn("[networking-only] company not linked:", args.applicationId, out.error)
  } catch (e: unknown) {
    console.warn("[networking-only] company not linked:", args.applicationId, e instanceof Error ? e.message : String(e))
  }
  return null
}
