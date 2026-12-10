// Closed and Not Interested: one click from the row, gone from the default
// list and its counts, back with "Show hidden (N)", restored with one click.

import { describe, it, expect, afterEach, vi } from "vitest"
import { render, screen, cleanup, fireEvent } from "@testing-library/react"
import { ApplicationCard, hiddenByLine, type Application } from "./ApplicationCard"
import { ApplicationsView } from "./ApplicationsView"
import { needOf } from "./applicationOrder"
import { APP_STATUSES, isHiddenStatus } from "../../_lib/applicationStatuses"
import { statusLabel } from "./vocab"

const app = (id: string, status: string, extra: Partial<Application> = {}): Application =>
  ({
    id, company_name: `Co ${id}`, job_title: "Analyst", location: null, application_status: status,
    applied_date: null, created_at: "2026-12-01T00:00:00.000Z", signal_score: null, signal_decision: null,
    jobfit_run_id: null, ...extra,
  }) as unknown as Application

afterEach(cleanup)

function view(apps: Application[], onSetStatus = vi.fn()) {
  render(
    <ApplicationsView
      applications={apps}
      nextInterviewFor={() => null}
      unanswered={[]}
      coachLabel="Coach"
      coachSourcedIds={new Set()}
      onCreated={() => {}}
      onSetStatus={onSetStatus}
    />,
  )
  return onSetStatus
}

describe("statuses", () => {
  it("are allowed values with labels", () => {
    expect(APP_STATUSES).toContain("closed")
    expect(APP_STATUSES).toContain("not_interested")
    expect(statusLabel("closed")).toBe("Closed")
    expect(statusLabel("not_interested")).toBe("Not interested")
    expect(isHiddenStatus("closed") && isHiddenStatus("not_interested") && !isHiddenStatus("withdrawn")).toBe(true)
  })
  it("a hidden job needs nothing (no Apply / Follow up button)", () => {
    expect(needOf(app("a", "closed") as any)).toBe("none")
    expect(needOf(app("a", "not_interested") as any)).toBe("none")
    expect(needOf(app("a", "saved") as any)).toBe("apply")
  })
})

describe("client tracker list", () => {
  const apps = [app("1", "saved"), app("2", "applied"), app("3", "closed"), app("4", "not_interested")]

  it("hides Closed and Not Interested by default, and from the All count", () => {
    view(apps)
    expect(screen.getAllByTestId("application-card")).toHaveLength(2)
    expect(screen.getByText("All 2")).toBeTruthy()
    expect(screen.queryByTestId("hidden-list")).toBeNull()
  })

  it("Show hidden (N) shows them again", () => {
    view(apps)
    fireEvent.click(screen.getByText("Show hidden (2)"))
    expect(screen.getByTestId("hidden-list").querySelectorAll('[data-testid="application-card"]')).toHaveLength(2)
    fireEvent.click(screen.getByTestId("toggle-hidden"))
    expect(screen.queryByTestId("hidden-list")).toBeNull()
  })

  it("no toggle when nothing is hidden", () => {
    view([app("1", "saved")])
    expect(screen.queryByTestId("toggle-hidden")).toBeNull()
  })

  it("one click marks a job Closed or Not interested", () => {
    const set = view([app("1", "applied")])
    fireEvent.click(screen.getByTestId("mark-closed"))
    expect(set).toHaveBeenLastCalledWith(expect.objectContaining({ id: "1" }), "closed")
    fireEvent.click(screen.getByTestId("mark-not-interested"))
    expect(set).toHaveBeenLastCalledWith(expect.objectContaining({ id: "1" }), "not_interested")
  })

  it("Restore puts back the status the job had before", () => {
    const hidden = { at: "2026-12-09T15:00:00Z", by_role: "client" as const, by_name: null, restore_to: "applied" }
    const set = view([app("1", "not_interested", { hidden })])
    fireEvent.click(screen.getByTestId("toggle-hidden"))
    fireEvent.click(screen.getByTestId("restore-job"))
    expect(set).toHaveBeenLastCalledWith(expect.objectContaining({ id: "1" }), "applied")
    expect(screen.getByTestId("hidden-by").textContent).toMatch(/^by you, Dec 9/)
  })

  it("everything hidden is not the empty tracker", () => {
    view([app("1", "closed")])
    expect(screen.queryByText("No jobs in your tracker yet.")).toBeNull()
    expect(screen.getByText("Show hidden (1)")).toBeTruthy()
  })
})

describe("who hid it", () => {
  it("names the client to the coach, and the coach to the client", () => {
    expect(hiddenByLine({ at: null, by_role: "client", by_name: "Ann", restore_to: "saved" }, "coach")).toBe("by the client")
    expect(hiddenByLine({ at: null, by_role: "coach", by_name: "Erin", restore_to: "saved" }, "client")).toBe("by coach Erin")
  })
  it("a card without a handler shows no buttons", () => {
    render(<ApplicationCard application={app("1", "saved")} />)
    expect(screen.queryByTestId("mark-closed")).toBeNull()
  })
})
