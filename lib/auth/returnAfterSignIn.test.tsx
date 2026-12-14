// lib/auth/returnAfterSignIn.test.tsx (vitest): back to the page you came from.

import { describe, it, expect, beforeEach } from "vitest"
import { RETURN_KEY, RETURN_TTL_MS, rememberReturn, takeReturn } from "./returnAfterSignIn"

beforeEach(() => localStorage.clear())

describe("return after sign-in", () => {
  it("remembers a dashboard page and returns it once", () => {
    rememberReturn("/dashboard/network/contacts/ct-1", 1000)
    expect(takeReturn(2000)).toBe("/dashboard/network/contacts/ct-1")
    expect(takeReturn(3000)).toBeNull()
  })

  it("keeps the query string", () => {
    rememberReturn("/dashboard/network?company_id=co-1", 1000)
    expect(takeReturn(2000)).toBe("/dashboard/network?company_id=co-1")
  })

  it.each([
    "https://evil.com/dashboard/x",
    "//evil.com/dashboard",
    "/dashboard/../../admin",
    "/\\evil.com",
    "/signal/jobfit",
    "javascript:alert(1)",
  ])("refuses %s", (bad) => {
    rememberReturn(bad, 1000)
    expect(localStorage.getItem(RETURN_KEY)).toBeNull()
    expect(takeReturn(2000)).toBeNull()
  })

  it("refuses a tampered stored value", () => {
    localStorage.setItem(RETURN_KEY, JSON.stringify({ path: "//evil.com", at: 1000 }))
    expect(takeReturn(2000)).toBeNull()
  })

  it("expires after an hour", () => {
    rememberReturn("/dashboard/tracker", 1000)
    expect(takeReturn(1000 + RETURN_TTL_MS + 1)).toBeNull()
  })
})
