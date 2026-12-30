// "Networking only, not applying": on the active list, never counted or worded
// as an application, flagged "Not applied" wherever someone writes or decides.

import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"

const authFetchMock = vi.fn()
vi.mock("../network/authFetch", () => ({
  authFetch: (...a: unknown[]) => authFetchMock(...a),
  getToken: async () => "t",
  subjectId: () => null,
  withSubject: (h: string) => h,
}))

import { ApplicationsView } from "./ApplicationsView"
import { needOf, needRank } from "./applicationOrder"
import { statusLabel } from "./vocab"
import { buildDashboard } from "../dashboardState"
import { appliedHeadline } from "../network/AppliedList"
import { AppliedHere } from "../network/contacts/[contactId]/AppliedHere"
import { MessageComposer } from "../network/contacts/[contactId]/MessageComposer"
import { ContactRequestsBlock } from "../coach/_contactRequests/ContactRequestsBlock"
import { APP_STATUSES, isHiddenStatus, statusText } from "../../_lib/applicationStatuses"

afterEach(() => { cleanup(); authFetchMock.mockReset() })

const NOW = new Date().toISOString()
const app = (id: string, application_status: string, over: object = {}) => ({
  id, application_status, applied_date: null, created_at: NOW, company_name: "Globex", job_title: `Job ${id}`,
  location: null, signal_score: null, signal_decision: null, jobfit_run_id: null, ...over,
})
const json = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => body } as unknown as Response)

describe("the status", () => {
  it("is pickable, labelled, and not a hidden status", () => {
    expect(APP_STATUSES).toContain("networking_only")
    expect(statusLabel("networking_only")).toBe("Networking only, not applying")
    expect(statusText("networking_only")).toBe("networking only, not applying")
    expect(statusText("not_interested")).toBe("not interested")
    expect(isHiddenStatus("networking_only")).toBe(false)
  })
  it("asks for neither Apply nor Follow up, and sorts with the to-dos", () => {
    const old = app("1", "networking_only", { applied_date: "2026-01-01" })
    expect(needOf(old)).toBe("none")
    expect(needRank(old)).toBe(4)
  })
})

describe("client tracker card", () => {
  it("stays on the list with its own chip, and never says applied or waiting", () => {
    render(
      <ApplicationsView
        applications={[app("1", "networking_only", { applied_date: "2026-12-01" }), app("2", "saved")]}
        nextInterviewFor={() => null} unanswered={[]} coachLabel="Coach" coachSourcedIds={new Set()} onCreated={() => {}}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: "Networking only, not applying 1" }))
    const text = screen.getByTestId("application-card").textContent ?? ""
    expect(text).toContain("Networking only, not applying")
    expect(text).not.toMatch(/applied|waiting/)
  })
})

describe("counts", () => {
  it("leaves the client's applied and live numbers alone", () => {
    const m = buildDashboard({ profile: null, contacts: [], interviews: [], applications: [app("1", "networking_only"), app("2", "applied")] })
    expect(m.appliedThisWeek).toBe(1)
    expect(m.liveApplications.map((a) => (a as { id?: string }).id)).toEqual(["2"])
  })
})

describe("contact page", () => {
  it("the headline counts only jobs that are not networking only", () => {
    expect(appliedHeadline([app("1", "networking_only")], "Globex")).toBe("You haven't applied at Globex. You're networking only.")
    expect(appliedHeadline([app("1", "networking_only"), app("2", "applied")], "Globex")).toBe("You've applied to a job at Globex.")
  })
  it("flags the job, without an old applied date", async () => {
    authFetchMock.mockImplementation(() => json({ ok: true, applications: [app("1", "networking_only", { applied_date: "2026-08-12" })] }))
    render(<AppliedHere companyId="co-1" companyName="Globex" />)
    expect(await screen.findByTestId("not-applied-flag")).toBeTruthy()
    expect(screen.queryByText("Aug 12")).toBeNull()
  })
  const compose = (status: string) => {
    authFetchMock.mockImplementation(() => json({ ok: true, applications: [app("1", status)] }))
    render(<MessageComposer contactId="c-1" companyId="co-1" companyName="Globex" firstName="Pat" draft={null} onSaved={() => {}} />)
  }
  it("says so where the message is written", async () => {
    compose("networking_only")
    expect((await screen.findByTestId("composer-not-applied")).textContent).toContain("Networking only for Job 1 at Globex")
  })
  it("and is gone once the job is Applied", async () => {
    compose("applied")
    await screen.findByText("Job 1 · applied")
    expect(screen.queryByTestId("composer-not-applied")).toBeNull()
  })
})

describe("Coach Home contact requests", () => {
  const row = (id: string, not_applied: boolean) => ({
    id, client_profile_id: "c", client_name: "Lily", job_title: "Analyst", company_name: "Globex", company_id: "co", status: "requested" as const,
    requested_at: NOW, notified_at: null, closed_at: null, closed_by_name: null, contact_id: null, not_applied,
  })
  it("flags only the networking only row", () => {
    render(<ContactRequestsBlock open={[row("a", true), row("b", false)]} done={[]} error={null} authFetch={vi.fn()} onChanged={() => {}} />)
    expect(screen.getAllByTestId("not-applied-flag")).toHaveLength(1)
  })
})
