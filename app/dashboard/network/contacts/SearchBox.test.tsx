// The board's search box keeps what is typed while the URL catches up.
// Before, the input was bound to ?q= directly and a late URL update put old
// text back into the box, so fast typing lost characters.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react"
import { useState } from "react"
import { SearchBox, SEARCH_DEBOUNCE_MS } from "./SearchBox"

// Stands in for the page: the URL value arrives LAG ms after a write, as
// router.replace does.
const LAG = 40
let setUrlFromOutside: (v: string) => void = () => {}
const commits: string[] = []
function Page() {
  const [url, setUrl] = useState("")
  setUrlFromOutside = setUrl
  return (
    <>
      <SearchBox value={url} onCommit={(v) => { commits.push(v); setTimeout(() => setUrl(v), LAG) }} />
      <span data-testid="url">{url}</span>
    </>
  )
}

const box = () => screen.getByTestId("contacts-search") as HTMLInputElement
const type = (v: string) => fireEvent.change(box(), { target: { value: v } })

describe("SearchBox", () => {
  beforeEach(() => { vi.useFakeTimers(); commits.length = 0 })
  afterEach(() => { cleanup(); vi.useRealTimers() })

  it("keeps every character typed, and writes the URL once typing pauses", () => {
    render(<Page />)
    type("m"); type("ma"); type("mar")
    expect(box().value).toBe("mar")
    expect(commits).toEqual([])
    act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS) })
    expect(commits).toEqual(["mar"])
    act(() => { vi.advanceTimersByTime(LAG) })
    expect(screen.getByTestId("url").textContent).toBe("mar")
    expect(box().value).toBe("mar")
  })

  it("a late URL write does not overwrite newer typing", () => {
    render(<Page />)
    type("mar")
    act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS) }) // "mar" sent, URL not there yet
    type("marc"); type("marcu")
    act(() => { vi.advanceTimersByTime(LAG) }) // "mar" lands in the URL
    expect(box().value).toBe("marcu")
    act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS + LAG) })
    expect(commits).toEqual(["mar", "marcu"])
    expect(box().value).toBe("marcu")
  })

  it("takes the URL's value when it changes elsewhere (Clear filters, back button)", () => {
    render(<Page />)
    type("acme")
    act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS + LAG) })
    act(() => { setUrlFromOutside("") })
    expect(box().value).toBe("")
    act(() => { setUrlFromOutside("globex") })
    expect(box().value).toBe("globex")
  })

  it("Clear filters mid-typing cancels the pending write", () => {
    render(<Page />)
    type("acm")
    act(() => { setUrlFromOutside("x") })
    act(() => { vi.advanceTimersByTime(SEARCH_DEBOUNCE_MS + LAG) })
    expect(commits).toEqual([])
    expect(box().value).toBe("x")
  })
})
