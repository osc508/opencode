import { expect, test } from "bun:test"
import { TextBufferRenderable, type Renderable } from "@opentui/core"
import { createAppFixture } from "./fixture/app"
import { directory, json } from "./fixture/tui-client"
import { build } from "../src/semantics/tree"

const session = {
  id: "ses_autocomplete_mount",
  title: "Autocomplete",
  projectID: "proj_test",
  location: { directory },
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 0, updated: 0 },
}

async function mount() {
  const setup = await createAppFixture({
    width: 100,
    height: 30,
    config: { animations: false, tabs: { mode: "off" } },
    args: { sessionID: session.id },
    fetch: (url) => {
      if (url.pathname === "/api/session") return json({ data: [session], cursor: {} })
      if (url.pathname === `/api/session/${session.id}`) return json({ data: session })
      if (url.pathname === `/api/session/${session.id}/message`) return json({ data: [], cursor: {} })
      if (url.pathname === `/api/session/${session.id}/inbox`) return json({ data: [] })
    },
  })
  // Counts mounted text renderables, hidden or not, so the hidden popup's rows show up.
  const count = (node: Renderable, text: string): number =>
    (node instanceof TextBufferRenderable && node.plainText.includes(text) ? 1 : 0) +
    node.getChildren().reduce((total, child) => total + count(child, text), 0)
  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("commands"))
  await setup.waitForVisualIdle({ quietFrames: 3 })
  return Object.assign(setup, { mounted: (text: string) => count(setup.renderer.root, text) })
}

test("the hidden autocomplete popup mounts no option rows", async () => {
  await using setup = await mount()
  expect(setup.mounted("Switch theme")).toBe(0)

  await setup.mockInput.typeText("/theme")
  await setup.waitForFrame((frame) => frame.includes("Switch theme"))
  expect(setup.mounted("Switch theme")).toBe(1)

  setup.mockInput.pressEscape()
  await setup.waitForFrame((frame) => !frame.includes("Switch theme"))
  expect(setup.mounted("Switch theme")).toBe(0)

  setup.mockInput.pressBackspace()
  await setup.waitForFrame((frame) => frame.includes("Switch theme"))
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Themes"))
})

test("slash autocomplete lists a command once and shows the alias the search names", async () => {
  await using setup = await mount()

  await setup.mockInput.typeText("/")
  await setup.waitForFrame((frame) => frame.includes("/agents"))
  expect(setup.mounted("Switch session")).toBe(1)
  expect(setup.mounted("Exit the app")).toBe(1)

  await setup.mockInput.typeText("resu")
  await setup.waitForFrame((frame) => frame.includes("/resume") && frame.includes("Switch session"))
  expect(setup.mounted("Switch session")).toBe(1)
  expect(setup.captureCharFrame()).not.toContain("/sessions")

  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Sessions"))
})

test("another suggestion in the same place is another option to a screen reader", async () => {
  await using setup = await mount()
  const active = () => {
    const { tree } = build(setup.renderer)
    const all = (element: typeof tree.root): (typeof tree.root)[] => [element, ...(element.children ?? []).flatMap(all)]
    const elements = all(tree.root)
    const key = elements.find((element) => element.key === tree.focus)?.activeDescendant
    return elements.find((element) => element.key === key)
  }

  await setup.mockInput.typeText("/")
  await setup.waitFor(() => active()?.label?.trim() === "/agents")
  const agents = active()?.key

  await setup.mockInput.typeText("m")
  await setup.waitFor(() => active() !== undefined && active()?.label?.trim() !== "/agents")
  expect(active()?.pos).toBe(1)
  expect(active()?.key).not.toBe(agents)

  setup.mockInput.pressBackspace()
  await setup.waitFor(() => active()?.label?.trim() === "/agents")
  expect(active()?.key).toBe(agents)
})

test("the semantic focus follows the user from the prompt to an option and back", async () => {
  await using setup = await mount()
  const focused = () => {
    const { tree } = build(setup.renderer)
    const find = (element: typeof tree.root): typeof tree.root | undefined =>
      element.key === tree.focus ? element : element.children?.map(find).find(Boolean)
    return find(tree.root)
  }

  await setup.mockInput.typeText("/")
  await setup.waitForFrame((frame) => frame.includes("/agents"))
  expect(focused()?.role).toBe("textbox")
  expect(focused()?.activeDescendant).toBeDefined()

  setup.mockInput.pressArrow("down")
  await setup.waitFor(() => focused()?.role === "option")
  expect(focused()?.pos).toBe(2)

  setup.mockInput.pressArrow("left")
  await setup.waitFor(() => focused()?.role === "textbox")

  setup.mockInput.pressArrow("right")
  setup.mockInput.pressArrow("down")
  await setup.waitFor(() => focused()?.role === "option")
  await setup.mockInput.typeText("a")
  await setup.waitFor(() => focused()?.role === "textbox")
})
