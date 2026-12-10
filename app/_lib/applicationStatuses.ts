// app/_lib/applicationStatuses.ts
//
// Single source of truth for the user-pickable subset of
// signal_applications.application_status. Used by:
//   - app/dashboard/tracker/page.tsx               client status edit
//   - app/dashboard/coach/clients/[clientId]/*     coach status edit
//                                                  (Phase 3 Commit 3.1)
//   - app/api/coach/clients/[clientId]/applications/[applicationId]/status
//                                                  server validation
//
// These eight are the whole of the DB CHECK constraint on
// signal_applications.application_status
// (supabase/migrations/20261115_client_supporters.sql). It used to accept a
// seventh, 'coach_recommended', which nothing ever wrote: recommend-job saves
// coach jobs as 'saved'. Who added a job is signal_applications.added_by_role.

export const APP_STATUSES = [
  "saved",
  "applied",
  "interviewing",
  "offer",
  "rejected",
  "withdrawn",
  // Hidden statuses (20261223_tracker_hidden_statuses.sql): the job leaves
  // the default tracker view and every next-action count. "Show hidden"
  // brings it back; any other status restores it.
  "closed",
  "not_interested",
] as const

/** Closed (the posting is gone) and Not Interested: off the active view. */
export const HIDDEN_STATUSES = ["closed", "not_interested"] as const

export function isHiddenStatus(s: unknown): boolean {
  return s === "closed" || s === "not_interested"
}

export type ApplicationStatus = (typeof APP_STATUSES)[number]

export function isValidApplicationStatus(s: unknown): s is ApplicationStatus {
  return typeof s === "string" && (APP_STATUSES as readonly string[]).includes(s)
}

// Canonical pill colors for each status value. Previously duplicated in:
//   - app/dashboard/tracker/page.tsx                STATUS_STYLE
//   - app/dashboard/coach/applications-recent/page.tsx  APP_STATUS_STYLE
// Both now import from here.
//
// LIGHT VALUES, BECAUSE EVERY SURFACE THAT RENDERS THESE IS LIGHT NOW.
//
// These were the dark-theme pills: a white 7% wash carrying #51ADE5, and so on
// down the list. Dropped on a white card they became pale ink on almost
// nothing. Measured on /dashboard/coach/applications-recent: `applied` 1.66:1,
// `interviewing` 2.38, `saved` 2.48, `withdrawn` 2.56, over three hundred
// elements on one screen. The tracker renders the same map on the same white
// and had the same problem.
//
// They are PLAIN VALUES rather than var(--sig-*) indirection, and that is a
// decision rather than an oversight. The indirection works by sitting inside a
// [data-coach-surface] subtree, and the tracker is not in one: it would have
// kept the dark fallbacks and stayed broken. All four consumers are light, so
// light is simply what the map is. IF THE COACHES CENTER EVER GOES BACK TO
// DARK, this map is one of the things that has to come back with it.
//
// Each is a pale tint of its own hue carrying an ink dark enough to read on it,
// the same shape as the lifecycle pills in LIGHT_COACH_EXTRAS.
export const APP_STATUS_STYLE: Record<string, { bg: string; color: string }> = {
  saved: { bg: "#DCEDF9", color: "#00569A" },
  // Peach fill, NAVY word. The word was the darkened orange, which is brown,
  // and brown is not in the palette. The fill is what says "applied".
  applied: { bg: "#FFEEDC", color: "#08203F" },
  interviewing: { bg: "#EDE4F9", color: "#5B3392" },
  // TEAL, NOT GREEN. An offer is the success state and success is teal.
  offer: { bg: "#D6EFEC", color: "#00757A" },
  rejected: { bg: "#FBE3E2", color: "#C0322F" },
  withdrawn: { bg: "#E9EEF4", color: "#3D5878" },
  closed: { bg: "#EEF0F3", color: "#4A5568" },
  not_interested: { bg: "#EEF0F3", color: "#4A5568" },
}
