// Coach Home "Contact requests": open rows with Close (confirmed), finished
// rows folded under Completed, header count = open only.

import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup, renderHook } from "@testing-library/react"
import { ContactRequestsBlock, useContactRequests, type ContactRequestRow } from "./ContactRequestsBlock"

afterEach(cleanup)

const row = (over: Partial<ContactRequestRow>): ContactRequestRow => ({
  id: "rq-1", client_profile_id: "client-1", client_name: "Lily Chen", job_title: "Analyst", company_name: "Globex",
  company_id: "co-1", status: "requested", requested_at: "2026-12-10T12:00:00Z", notified_at: null, closed_at: null,
  closed_by_name: null, contact_id: null, ...over,
})
const json = (body: unknown, ok = true) => Promise.resolve({ ok, status: ok ? 200 : 500, json: async () => body } as unknown as Response)

describe("useContactRequests", () => {
  it("splits open from completed, counts open only, newest finished first", async () => {
    const fetcher = vi.fn(() => json({ ok: true, requests: [
      row({ id: "a" }),
      row({ id: "b", status: "notified", notified_at: "2026-12-11T12:00:00Z" }),
      row({ id: "c", status: "closed", closed_at: "2026-12-13T12:00:00Z" }),
    ] }))
    const { result } = renderHook(() => useContactRequests(fetcher))
    await waitFor(() => expect(result.current.open).not.toBeNull())
    expect(result.current.openCount).toBe(1)
    expect(result.current.done!.map((r) => r.id)).toEqual(["c", "b"])
  })
})

describe("ContactRequestsBlock", () => {
  it("closes only after confirming, on the client's scope, then reloads", async () => {
    const fetcher = vi.fn((_url: string, _opts?: RequestInit) => json({ ok: true }))
    const onChanged = vi.fn()
    render(<ContactRequestsBlock open={[row({})]} done={[]} error={null} authFetch={fetcher} onChanged={onChanged} />)
    fireEvent.click(screen.getByTestId("close-request"))
    expect(fetcher).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId("close-request-confirm"))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(fetcher.mock.calls[0][0]).toBe("/api/network/contact-requests/rq-1/close?client_profile_id=client-1")
  })

  it("Cancel backs out without closing", () => {
    const fetcher = vi.fn()
    render(<ContactRequestsBlock open={[row({})]} done={[]} error={null} authFetch={fetcher} onChanged={() => {}} />)
    fireEvent.click(screen.getByTestId("close-request"))
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(fetcher).not.toHaveBeenCalled()
    expect(screen.getByTestId("close-request")).toBeTruthy()
  })

  it("folds completed requests under Completed (N)", () => {
    render(<ContactRequestsBlock open={[]} done={[row({ id: "c", status: "closed", closed_at: "2026-12-13T12:00:00Z", closed_by_name: "Erin" })]} error={null} authFetch={vi.fn()} onChanged={() => {}} />)
    expect(screen.queryByTestId("contact-requests-completed")).toBeNull()
    fireEvent.click(screen.getByText(/Completed \(1\)/))
    expect(screen.getByTestId("contact-requests-completed").textContent).toContain("Closed by Erin")
  })
  it("two jobs at one company: each notified request names its own contact", () => {
    const done = [
      row({ id: "a", job_title: "Marketing Coordinator", status: "notified", notified_at: "2026-12-18T12:00:00Z", contact_id: "ct-1", contact_name: "Debbie Acker" }),
      row({ id: "b", job_title: "Outreach Specialist", status: "notified", notified_at: "2026-12-18T13:00:00Z", contact_id: "ct-2", contact_name: "Tiffany McLean" }),
    ]
    render(<ContactRequestsBlock open={[]} done={done} error={null} authFetch={vi.fn()} onChanged={() => {}} />)
    fireEvent.click(screen.getByText(/Completed \(2\)/))
    const links = screen.getAllByTestId("request-contact-link")
    expect(links.map((a) => a.textContent)).toEqual(["Debbie Acker", "Tiffany McLean"])
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "/dashboard/network/contacts/ct-1?client_profile_id=client-1",
      "/dashboard/network/contacts/ct-2?client_profile_id=client-1",
    ])
  })
})
