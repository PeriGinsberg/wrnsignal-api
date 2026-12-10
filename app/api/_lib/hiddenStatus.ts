// Who marked a job Closed or Not Interested, when, and the status it had
// before (for Restore). Read from signal_applications_status_history, which
// every status writer appends to through logStatusChange(); no columns of
// its own (20261223_tracker_hidden_statuses.sql).

import type { SupabaseClient } from "@supabase/supabase-js"
import { isHiddenStatus } from "../../_lib/applicationStatuses"

export type HiddenInfo = {
  at: string
  by_role: "client" | "coach" | null
  by_name: string | null
  /** The status before it was hidden; Restore puts it back. */
  restore_to: string
}

/** Rows with a hidden status get `hidden: HiddenInfo`; the rest are unchanged. */
export async function withHiddenInfo<T extends { id: string; profile_id: string; application_status: string }>(
  sb: SupabaseClient,
  apps: T[],
): Promise<Array<T & { hidden?: HiddenInfo }>> {
  const hidden = apps.filter((a) => isHiddenStatus(a.application_status))
  if (!hidden.length) return apps
  const { data: rows, error } = await sb
    .from("signal_applications_status_history")
    .select("application_id, from_status, to_status, changed_at, changed_by")
    .in("application_id", hidden.map((a) => a.id))
    .order("changed_at", { ascending: false })
  if (error) console.warn("[hiddenStatus] history read failed:", error.message)
  const latest = new Map<string, any>()
  for (const r of rows ?? []) {
    const app = hidden.find((a) => a.id === r.application_id)
    if (app && r.to_status === app.application_status && !latest.has(r.application_id)) latest.set(r.application_id, r)
  }
  const byIds = [...new Set([...latest.values()].map((r) => r.changed_by).filter(Boolean))] as string[]
  const names = new Map<string, string>()
  if (byIds.length) {
    const { data: profs } = await sb.from("client_profiles").select("id, name").in("id", byIds)
    for (const p of profs ?? []) names.set(p.id as string, String(p.name ?? "").trim())
  }
  return apps.map((a) => {
    if (!isHiddenStatus(a.application_status)) return a
    const r = latest.get(a.id)
    const restore = r?.from_status && !isHiddenStatus(r.from_status) ? String(r.from_status) : "saved"
    return {
      ...a,
      hidden: {
        at: r?.changed_at ?? null,
        by_role: r?.changed_by ? (r.changed_by === a.profile_id ? "client" : "coach") : null,
        by_name: r?.changed_by ? names.get(r.changed_by) || null : null,
        restore_to: restore,
      },
    }
  })
}
