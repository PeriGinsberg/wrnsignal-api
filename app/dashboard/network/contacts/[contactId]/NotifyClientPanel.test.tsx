// Notify client with two open requests at one company (two jobs, say two
// departments): both are listed with their job, the coach notifies the one
// this contact is for, and the other stays open for another contact.

import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"
import { NotifyClientPanel } from "./NotifyClientPanel"

const authFetchMock = vi.fn()
vi.mock("../../authFetch", () => ({
  authFetch: (...args: unknown[]) => authFetchMock(...args),
}))

afterEach(() => { cleanup(); authFetchMock.mockReset() })

const json = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => body } as unknown as Response)

describe("NotifyClientPanel", () => {
  it("lists every open request at the company and notifies only the one picked", async () => {
    let requests = [
      { id: "rq-a", status: "requested", requested_at: "2026-12-17T12:00:00Z", job_title: "Marketing Coordinator", company_name: "NC State" },
      { id: "rq-b", status: "requested", requested_at: "2026-12-17T12:01:00Z", job_title: "Outreach Specialist", company_name: "NC State" },
    ]
    authFetchMock.mockImplementation((url: string, opts?: RequestInit) => {
      if (opts?.method === "POST") {
        requests = requests.map((r) => (url.includes(r.id) ? { ...r, status: "notified" } : r))
        return json({ ok: true, emailed_to: "client@example.com" })
      }
      return json({ ok: true, requests })
    })

    render(<NotifyClientPanel contactId="ct-1" companyId="co-1" hasDraft={false} />)
    await waitFor(() => expect(screen.getAllByTestId("notify-client-button")).toHaveLength(2))
    const text = screen.getByTestId("notify-client").textContent ?? ""
    expect(text).toContain("for Marketing Coordinator")
    expect(text).toContain("for Outreach Specialist")

    fireEvent.click(screen.getAllByTestId("notify-client-button")[1])
    await waitFor(() => expect(screen.getAllByTestId("notify-client-button")).toHaveLength(1))

    const post = authFetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST")!
    expect(post[0]).toBe("/api/network/contact-requests/rq-b/notify")
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ contact_id: "ct-1" })
    const left = screen.getByTestId("notify-client").textContent ?? ""
    expect(left).toContain("for Marketing Coordinator")
    expect(left).not.toContain("for Outreach Specialist")
    expect(left).toContain("Client notified. Email sent to client@example.com.")
  })
})
