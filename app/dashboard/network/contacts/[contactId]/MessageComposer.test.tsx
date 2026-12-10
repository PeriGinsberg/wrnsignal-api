// The composer's library prefill. What must hold:
//   - a fresh draft opens on the due step, on the preferred channel, merged
//   - Kind/Channel swap the text only while nobody has edited it
//   - an existing draft is never overwritten by the library
//   - with no library context, nothing is fetched and nothing changes

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react"
import { MessageComposer, type LibraryContext, type Message } from "./MessageComposer"

const authFetchMock = vi.fn()
vi.mock("../../authFetch", () => ({
  authFetch: (...args: unknown[]) => authFetchMock(...args),
  getToken: async () => "test-token",
  subjectId: () => null,
  withSubject: (href: string) => href,
}))

const LIBRARY = [
  { message_set: "Beauty Leader", channel: "email", kind: "touch_1", when_label: "Day 0", subject: "Fellow [Something in Common] at [Company]", body: "Hi [First Name], from Touch 1.", how_to_use: "Send first." },
  { message_set: "All", channel: "email", kind: "touch_2", when_label: "About Day 7", subject: "Re: [original subject]", body: "Hi [First Name], following up.", how_to_use: null },
  { message_set: "All", channel: "email", kind: "application_note", when_label: null, subject: "Applying for [Role title] at [Company]", body: "Hi [First Name], I applied.", how_to_use: null },
]
const SEGMENTS = [{ name: "Beauty", default_message_set: "Beauty Leader" }]

const json = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => body } as unknown as Response)

const CTX: LibraryContext = {
  messageSet: null, segment: "Beauty", inCommon: "Duke", preferredChannel: "email",
  nextDueReason: null, originalSubject: null,
}

const renderComposer = (over: Partial<Parameters<typeof MessageComposer>[0]> = {}) =>
  render(
    <MessageComposer
      contactId="c-1" companyId={null} companyName="Sephora" firstName="Priya"
      draft={null} onSaved={() => {}} library={CTX} {...over}
    />,
  )

const body = () => screen.getByTestId("composer-body") as HTMLTextAreaElement
const subject = () => screen.getByTestId("composer-subject") as HTMLInputElement

afterEach(cleanup)
beforeEach(() => {
  authFetchMock.mockReset()
  authFetchMock.mockImplementation((url: string) =>
    url.endsWith("/library") ? json({ ok: true, library: LIBRARY, segments: SEGMENTS }) : json({ ok: true, applications: [] }))
})

describe("MessageComposer library prefill", () => {
  it("opens on Touch 1 from the segment default, merged", async () => {
    renderComposer()
    await waitFor(() => expect(body().value).toBe("Hi Priya, from Touch 1."))
    expect(subject().value).toBe("Fellow Duke at Sephora")
    expect(screen.getByTestId("composer-library").textContent).toMatch(/Beauty Leader.*segment's default.*Day 0/)
    expect((screen.getByTestId("composer-type") as HTMLSelectElement).value).toBe("touch_1")
  })

  it("opens on the due step, with [original subject] from the sent Touch 1", async () => {
    renderComposer({ library: { ...CTX, nextDueReason: "touch_2", originalSubject: "Fellow Duke at Sephora" } })
    await waitFor(() => expect(subject().value).toBe("Re: Fellow Duke at Sephora"))
    expect((screen.getByTestId("composer-type") as HTMLSelectElement).value).toBe("touch_2")
  })

  it("swaps the text on a Kind change while untouched, and lists prompts to fill", async () => {
    renderComposer()
    await waitFor(() => expect(body().value).toBe("Hi Priya, from Touch 1."))
    fireEvent.change(screen.getByTestId("composer-type"), { target: { value: "application_note" } })
    expect(body().value).toBe("Hi Priya, I applied.")
    expect(subject().value).toBe("Applying for [Role title] at Sephora")
    expect(screen.getByTestId("composer-to-fill").textContent).toContain("[Role title]")
  })

  it("keeps the writer's edits when the Kind changes", async () => {
    renderComposer()
    await waitFor(() => expect(body().value).toBe("Hi Priya, from Touch 1."))
    fireEvent.change(body(), { target: { value: "My own words." } })
    fireEvent.change(screen.getByTestId("composer-type"), { target: { value: "touch_2" } })
    expect(body().value).toBe("My own words.")
  })

  it("never overwrites an existing draft", async () => {
    const draft: Message = { id: "d-1", type: "touch_1", action_date: "2026-12-01", body: "Saved draft.", channel: "email", subject: "Mine", status: "draft", application_id: null }
    renderComposer({ draft })
    await waitFor(() => expect(authFetchMock).toHaveBeenCalledWith("/api/network/contacts/c-1/library"))
    await new Promise((r) => setTimeout(r, 0))
    expect(body().value).toBe("Saved draft.")
    expect(subject().value).toBe("Mine")
    expect(screen.queryByTestId("composer-library")).toBeNull()
  })

  it("does nothing without library context", async () => {
    renderComposer({ library: null })
    await new Promise((r) => setTimeout(r, 0))
    expect(authFetchMock.mock.calls.some((c) => String(c[0]).endsWith("/library"))).toBe(false)
    expect(body().value).toBe("")
  })
})
