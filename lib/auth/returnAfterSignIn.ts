// lib/auth/returnAfterSignIn.ts
//
// Back to the page you came from, after signing in.
//
// A signed-out visit to any /dashboard page shows the sign-in form in place.
// The magic link it sends lands on a fixed page chosen by role
// (app/api/auth/send-link), so a link from an email to one contact used to be
// lost at the door. Now the form remembers the page it was shown on, and the
// first signed-in load after the link sends the user there.
//
// REMEMBERED IN THE BROWSER, NOT IN THE MAGIC LINK. Putting the path in the
// link's redirect would need every possible page on Supabase's redirect
// allow-list; anything not on it silently falls back to the Site URL. The cost
// of the browser route: a link opened on a different device lands on the role
// page, exactly as before.
//
// SAFE SAME-SITE PATHS ONLY: isSafeReturn (dashboard paths, no scheme, no
// protocol-relative, no traversal, no backslashes, no control characters),
// checked when stored AND when read, since storage is writable by any script
// on the origin. Expires after an hour, and is used once.

import { isSafeReturn } from "../network-tracker/safeReturn"

export const RETURN_KEY = "signal_return_after_sign_in"
export const RETURN_TTL_MS = 60 * 60 * 1000

/** Remember the current page, if it is one worth coming back to. */
export function rememberReturn(path: string, now = Date.now()): void {
  try {
    if (!isSafeReturn(path)) { localStorage.removeItem(RETURN_KEY); return }
    localStorage.setItem(RETURN_KEY, JSON.stringify({ path: path.trim(), at: now }))
  } catch { /* storage unavailable: the role page is still a fine landing */ }
}

/** The remembered page, once: cleared on read whether or not it is used. */
export function takeReturn(now = Date.now()): string | null {
  try {
    const raw = localStorage.getItem(RETURN_KEY)
    localStorage.removeItem(RETURN_KEY)
    if (!raw) return null
    const { path, at } = JSON.parse(raw) as { path?: unknown; at?: unknown }
    if (typeof at !== "number" || now - at > RETURN_TTL_MS || at > now) return null
    return isSafeReturn(path) ? path.trim() : null
  } catch {
    return null
  }
}
