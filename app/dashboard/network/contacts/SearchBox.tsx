"use client"

// The board's search box. The URL is the filter state (?q=), but the box
// cannot be bound to it directly: router.replace lands a moment after each
// keystroke, so the box re-rendered with the previous URL value in between and
// a fast typist lost characters (Erin, 2026-12-18).
//
// So the box owns what is typed and sends it to the URL once typing pauses.
// It takes the URL's value back only when the URL changes from somewhere
// else: Clear filters, the back button, a shared link.

import { useEffect, useRef, useState, type CSSProperties } from "react"

export const SEARCH_DEBOUNCE_MS = 250

export function SearchBox({ value, onCommit, style }: {
  /** ?q= as the URL has it now. */
  value: string
  /** Write a new ?q= to the URL. */
  onCommit: (v: string) => void
  style?: CSSProperties
}) {
  const [text, setText] = useState(value)
  // The last value this box sent to the URL. A URL value equal to it is our
  // own write coming back, and must not overwrite newer typing.
  const sent = useRef(value)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const commit = useRef(onCommit)
  commit.current = onCommit

  useEffect(() => {
    if (value === sent.current) return
    sent.current = value
    if (timer.current) clearTimeout(timer.current)
    setText(value)
  }, [value])

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  function change(v: string) {
    setText(v)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      sent.current = v
      commit.current(v)
    }, SEARCH_DEBOUNCE_MS)
  }

  return (
    <input
      type="search"
      value={text}
      onChange={(e) => change(e.target.value)}
      placeholder="Search by name, company, title"
      aria-label="Search contacts"
      data-testid="contacts-search"
      style={style}
    />
  )
}
