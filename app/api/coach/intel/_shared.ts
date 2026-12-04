// Shared by the Company Intel routes: the caller must be a coach AND on the
// INTEL_VIEWER_PROFILE_IDS allowlist (lib/intel/view.ts isIntelViewer). The
// pages show every coach's clients' names, so "any coach" is not enough.
import type { SupabaseClient } from "@supabase/supabase-js"
import { getAuthedUser, getProfileId, getSupabaseAdmin } from "@/lib/collab/identity"
import { assertCoach, HttpError } from "@/lib/match/jobQueue"
import { isIntelViewer } from "@/lib/intel/view"
import { errorStatus } from "@/app/api/_lib/routeError"
import { withCorsJson } from "@/app/api/_lib/cors"

export async function intelCaller(req: Request) {
  const { userId, email } = await getAuthedUser(req)
  const profileId = await getProfileId(userId, email)
  const sb = getSupabaseAdmin()
  await assertCoach(sb, profileId)
  if (!isIntelViewer(profileId)) throw new HttpError(403, "Forbidden: Company Intel is not open to this account")
  return { sb, profileId }
}

/** Every row of a filtered read, 1000 at a time. */
export async function rowsWhere<T>(sb: SupabaseClient, table: string, cols: string, col: string, values: string[]): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < values.length; i += 200) {
    const part = values.slice(i, i + 200)
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from(table).select(cols).in(col, part).order("id").range(from, from + 999)
      if (error) throw new Error(`${table}: ${error.message}`)
      out.push(...((data ?? []) as T[]))
      if (!data || data.length < 1000) break
    }
  }
  return out
}

export function fail(req: Request, err: unknown) {
  const status = err instanceof HttpError ? err.status : errorStatus(err)
  const msg = (err as any)?.message || String(err)
  if (status >= 500) console.error("[intel]", msg)
  return withCorsJson(req, { ok: false, error: msg }, status)
}
