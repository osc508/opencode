import { expect, test } from "bun:test"
import type { SessionMessageInfo } from "@opencode/client"
import type { Element } from "osc508"
import { build } from "../src/semantics/tree"
import { createAppFixture } from "./fixture/app"
import { tmpdir } from "./fixture/fixture"
import { directory, json } from "./fixture/tui-client"
import { waitForHighlightedFrame } from "./fixture/frame"

const turns = 60
const page = 20

/** A session that comes a page at a time, and what a screen reader has of it. */
async function open(state: string, height: number, older: () => Promise<Response | undefined>) {
  const session = {
    id: "ses_semantics_history",
    title: "History",
    projectID: "proj_test",
    location: { directory },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, updated: 0 },
  }
  const id = (turn: number, role: number) => `msg_${String(turn).padStart(6, "0")}_${role}`
  const messages: SessionMessageInfo[] = Array.from({ length: turns }, (_, turn) => [
    { type: "user" as const, id: id(turn, 0), text: `Part ${turn * 2}`, time: { created: turn * 10 } },
    {
      type: "assistant" as const,
      id: id(turn, 1),
      agent: "build",
      model: { providerID: "fixture", id: "fixture" },
      finish: "stop" as const,
      time: { created: turn * 10 + 1, completed: turn * 10 + 2 },
      content: [{ type: "text" as const, text: `Part ${turn * 2 + 1}` }],
    },
  ]).flat()
  const newest = messages.toReversed()
  const app = await createAppFixture({
    width: 100,
    height,
    state,
    args: { sessionID: session.id },
    config: { animations: false, session: { verbosity: "medium" }, tabs: { enabled: false } },
    fetch: async (url) => {
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`) {
        const from = Number(url.searchParams.get("cursor") ?? 0)
        const failed = from > 0 ? await older() : undefined
        if (failed) return failed
        const next = from + page
        return json({
          data: newest.slice(from, next),
          cursor: next < newest.length ? { next: String(next) } : {},
        })
      }
      if (url.pathname.endsWith("/inbox") || url.pathname.endsWith("/permission")) return json({ data: [] })
    },
  })
  await app.ready
  await waitForHighlightedFrame(app, (frame) => frame.includes(`Part ${turns * 2 - 1}`))
  await app.waitForVisualIdle({ quietFrames: 3 })
  const parts = () => {
    const all = (element: Element): Element[] => [element, ...(element.children ?? []).flatMap(all)]
    return all(build(app.renderer).root).flatMap((element) => {
      const number = element.role === "text" && /^Part (\d+)/.exec(element.label ?? "")
      return number ? [{ number: Number(number[1]), element }] : []
    })
  }
  /** What the terminal does when the screen reader's cursor gets to a part. */
  const land = async (key: string) => {
    const { element } = parts().find((part) => part.element.key === key)!
    element.onAction?.({ key, name: "scroll_into_view" })
    await app.renderOnce()
    await app.waitForVisualIdle({ quietFrames: 2 })
  }
  return { app, parts, land }
}

/** In a tall window, all of what's there at first is in view, so nothing scrolls. */
test.each([20, 70])(
  "loads the older part of a session as a screen reader goes up (%i rows)",
  async (height) => {
    await using state = await tmpdir()
    const { app, parts, land } = await open(state.path, height, async () => undefined)
    await using _ = app
    await app.mockInput.typeText("half a question")
    await app.waitForVisualIdle({ quietFrames: 2 })
    const focus = build(app.renderer).focus
    expect(parts()[0]!.number).toBeGreaterThan(90)
    const read: number[] = []
    let current = parts().at(-1)!
    while (true) {
      const key = current.element.key!
      await land(key)
      const index = parts().findIndex((part) => part.element.key === key)
      // It's the same element with the same text, and it's in view, whatever came above it.
      expect(parts()[index]!.number).toBe(current.number)
      expect(parts()[index]!.element.bounds).toBeDefined()
      read.push(current.number)
      if (index === 0) break
      current = parts()[index - 1]!
    }
    expect(read).toEqual(Array.from({ length: turns * 2 }, (_, index) => turns * 2 - 1 - index))
    // That's the start, so there's nothing more to ask for.
    expect(parts()[0]!.element.actions).toBeUndefined()
    const tree = build(app.renderer)
    expect(tree.focus).toBe(focus)
    expect(app.captureCharFrame()).toContain("half a question")
  },
  30_000,
)

test("leaves the reader where they went when older messages come late, and tries again after a failure", async () => {
  await using state = await tmpdir()
  let asked = 0
  let answer = Promise.withResolvers<Response | undefined>()
  const { app, parts, land } = await open(state.path, 20, () => {
    asked++
    return answer.promise
  })
  await using _ = app
  const first = parts()[0]!
  await land(first.element.key!)
  await land(first.element.key!)
  // It's on its way, so it isn't asked for twice.
  expect(asked).toBe(1)
  answer.resolve(json({ message: "offline" }, { status: 503 }))
  await app.waitForVisualIdle({ quietFrames: 3 })
  expect(parts()[0]!.number).toBe(first.number)
  expect(parts()[0]!.element.bounds).toBeDefined()

  // At the top, getting there again is enough, though nothing scrolls.
  answer = Promise.withResolvers()
  await land(first.element.key!)
  expect(asked).toBe(2)
  // The reader goes down again before it comes.
  const last = parts().at(-1)!
  await land(last.element.key!)
  const shown = () => parts().flatMap((part) => (part.element.bounds ? [part.number] : []))
  const before = shown()
  expect(before).toContain(last.number)
  answer.resolve(undefined)
  await app.waitFor(() => parts()[0]!.number < first.number)
  await app.waitForVisualIdle({ quietFrames: 3 })
  expect(shown()).toEqual(before)
  expect(parts().find((part) => part.number === first.number)!.element.key).toBe(first.element.key)
}, 30_000)
