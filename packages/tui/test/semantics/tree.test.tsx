/** @jsxImportSource @opentui/solid */
import { InputRenderable, type ScrollBoxRenderable } from "@opentui/core"
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { format } from "osc508"
import { createSignal, For, Show } from "solid-js"
import { Semantics } from "../../src/semantics"
import { build } from "../../src/semantics/tree"

test("describes text, fields and clickable boxes, and leaves out decoration", async () => {
  const clicks: string[] = []
  const app = await testRender(
    () => (
      <box>
        <text>┃ ─── ⋯</text>
        <box flexDirection="row" gap={1}>
          <text>enter</text>
          <text>send</text>
        </box>
        <box onMouseUp={() => clicks.push("settings")}>
          <text>Settings</text>
        </box>
        <input placeholder="Search" />
      </box>
    ),
    { width: 40, height: 10 },
  )
  await app.renderOnce()
  const tree = build(app.renderer)
  expect(format(tree)).toBe(
    [
      'group "OpenCode"',
      '  text "enter send"',
      '  button "Settings" [click]',
      '  textbox "Text" value="" placeholder="Search" caret=0 [focus, set_value, set_selection]',
    ].join("\n"),
  )
  // Each element says where it is: the joined text spans both words of its row.
  expect(tree.root.children!.map((element) => element.bounds)).toEqual([
    { col: 0, row: 1, cols: 10, rows: 1 },
    { col: 0, row: 2, cols: 40, rows: 1 },
    { col: 0, row: 3, cols: 40, rows: 1 },
  ])
  expect(tree.root.bounds).toEqual({ col: 0, row: 0, cols: 40, rows: 10 })
  const button = tree.root.children!.find((element) => element.role === "button")!
  button.onAction!({ key: button.key!, name: "click" })
  expect(clicks).toEqual(["settings"])
  app.renderer.destroy()
})

test("types into a field and moves its caret", async () => {
  let field: InputRenderable | undefined
  const app = await testRender(
    () => (
      <input
        ref={(value: InputRenderable) => {
          field = value
          Semantics.bind(() => ({ role: "searchbox", label: "Find" }))(value)
        }}
      />
    ),
    { width: 40, height: 3 },
  )
  await app.renderOnce()
  const key = build(app.renderer).root.children![0]!.key!
  build(app.renderer).root.children![0]!.onAction!({ key, name: "set_value", value: "naïve 👋" })
  await app.renderOnce()
  expect(field!.plainText).toBe("naïve 👋")
  expect(build(app.renderer).root.children![0]).toMatchObject({
    role: "searchbox",
    label: "Find",
    value: "naïve 👋",
    selection: { anchor: 7, focus: 7 },
  })
  build(app.renderer).root.children![0]!.onAction!({ key, name: "set_selection", selection: { anchor: 2, focus: 2 } })
  await app.renderOnce()
  expect(build(app.renderer).root.children![0]!.selection).toEqual({ anchor: 2, focus: 2 })
  app.renderer.destroy()
})

test("lists options with their place, and keeps the rest of the screen out of reach behind a dialog", async () => {
  const [open, setOpen] = createSignal(false)
  const [selected, setSelected] = createSignal(0)
  const options = ["Build", "Plan", "Review"]
  const app = await testRender(
    () => (
      <box>
        <box onMouseUp={() => setOpen(true)}>
          <text>Agents</text>
        </box>
        <Show when={open()}>
          <box
            ref={Semantics.bind(() => ({
              role: "dialog",
              modal: true,
              actions: ["dismiss"],
              act: () => setOpen(false),
            }))}
          >
            <text>Select agent</text>
            <box ref={Semantics.bind(() => ({ role: "listbox", label: "Agents" }))}>
              <For each={options}>
                {(option, index) => (
                  <box
                    ref={Semantics.bind(() => ({
                      role: "option",
                      label: option,
                      selected: index() === selected(),
                      current: index() === selected(),
                      pos: index() + 1,
                      size: options.length,
                      contents: "none",
                      actions: ["click", "focus"],
                      act: () => setSelected(index()),
                    }))}
                  >
                    <text>{`› ${option}`}</text>
                  </box>
                )}
              </For>
            </box>
          </box>
        </Show>
      </box>
    ),
    { width: 40, height: 10 },
  )
  await app.renderOnce()
  setOpen(true)
  await app.renderOnce()
  const tree = build(app.renderer)
  expect(format(tree)).toBe(
    [
      'group "OpenCode"',
      '  button "Agents"',
      '  dialog "Select agent" [dismiss]',
      '    text "Select agent"',
      '    listbox "Agents"',
      '      option "Build" selected 1/3 [click, focus] *',
      '      option "Plan" 2/3 [click, focus]',
      '      option "Review" 3/3 [click, focus]',
    ].join("\n"),
  )
  const plan = tree.root.children![1]!.children![1]!.children![1]!
  plan.onAction!({ key: plan.key!, name: "focus" })
  await app.renderOnce()
  expect(build(app.renderer).focus).toBe(plan.key)
  app.renderer.destroy()
})

test("keeps the focus in a field while its list has a current item, unless the user went there", async () => {
  const [selected, setSelected] = createSignal(0)
  const [shown, setShown] = createSignal(true)
  const [visited, setVisited] = createSignal(false)
  const app = await testRender(
    () => (
      <box>
        <input
          ref={(value) => {
            Semantics.bind(() => ({ role: "combobox", label: "Find", expanded: shown() }))(value)
            value.focus()
          }}
        />
        <Show when={shown()}>
          <box ref={Semantics.bind(() => ({ key: "results", role: "listbox", label: "Results" }))}>
            <For each={["Build", "Plan"]}>
              {(option, index) => (
                <box
                  ref={Semantics.bind(() => ({
                    key: option,
                    role: "option",
                    label: option,
                    current: index() === selected(),
                    visited: visited(),
                    contents: "none",
                  }))}
                >
                  <text>{option}</text>
                </box>
              )}
            </For>
          </box>
        </Show>
      </box>
    ),
    { width: 40, height: 10 },
  )
  await app.renderOnce()
  const field = () => {
    const tree = build(app.renderer)
    const element = tree.root.children![0]!
    expect(tree.focus).toBe(element.key)
    return element
  }
  expect(field()).toMatchObject({ activeDescendant: "Build", controls: ["results"] })
  setSelected(1)
  await app.renderOnce()
  expect(field().activeDescendant).toBe("Plan")
  setVisited(true)
  const tree = build(app.renderer)
  expect(tree.focus).toBe("Plan")
  expect(tree.root.children![0]!.activeDescendant).toBeUndefined()
  expect(tree.root.children![0]!.controls).toEqual(["results"])
  setVisited(false)
  setShown(false)
  await app.renderOnce()
  expect(field().activeDescendant).toBeUndefined()
  app.renderer.destroy()
})

test("describes what's scrolled out of a conversation, as text without a place on the screen", async () => {
  let scroll: ScrollBoxRenderable | undefined
  const app = await testRender(
    () => (
      <scrollbox
        height={2}
        ref={(value: ScrollBoxRenderable) => {
          scroll = value
          Semantics.bind(() => ({ role: "region", label: "Conversation", scrolledOut: true }))(value)
        }}
      >
        <box ref={Semantics.bind(() => ({ role: "group", label: "You", contents: "text" }))} onMouseUp={() => {}}>
          <text>Hello</text>
        </box>
        <box onMouseUp={() => {}}>
          <text>1 tool</text>
        </box>
        <text>Goodbye</text>
      </scrollbox>
    ),
    { width: 40, height: 4 },
  )
  await app.renderOnce()
  const top = build(app.renderer)
  expect(format(top)).toBe(
    [
      'group "OpenCode"',
      '  region "Conversation"',
      '    group "You"',
      '      text "Hello"',
      '    button "1 tool" [click]',
      '    text "Goodbye"',
      '  scrollbar "Conversation" num=0 [scroll_up, scroll_down]',
    ].join("\n"),
  )
  expect(top.root.children![0]!.children![2]!.bounds).toBeUndefined()
  scroll!.scrollTop = 2
  await app.renderOnce()
  const bottom = build(app.renderer).root.children![0]!
  // The elements are the same ones, so a screen reader that's reading the first one stays there.
  expect(bottom.children!.map((element) => element.key)).toEqual(
    top.root.children![0]!.children!.map((element) => element.key),
  )
  expect(bottom.children![0]!.bounds).toBeUndefined()
  expect(bottom.children![2]!.bounds).toBeDefined()
  app.renderer.destroy()
})

test("says where each choice is in a list that's shown in full", async () => {
  const app = await testRender(
    () => (
      <box ref={Semantics.bind(() => ({ role: "listbox", label: "Permission choices" }))}>
        <box ref={Semantics.bind(() => ({ role: "option", label: "Allow once", contents: "none" }))} height={1} />
        <box ref={Semantics.bind(() => ({ role: "option", label: "Reject", contents: "none" }))} height={1} />
      </box>
    ),
    { width: 40, height: 4 },
  )
  await app.renderOnce()
  expect(format(build(app.renderer))).toBe(
    [
      'group "OpenCode"',
      '  listbox "Permission choices"',
      '    option "Allow once" 1/2',
      '    option "Reject" 2/2',
    ].join("\n"),
  )
  app.renderer.destroy()
})

test("says how far down a conversation is, without a bar on screen too", async () => {
  let scroll: ScrollBoxRenderable | undefined
  const app = await testRender(
    () => (
      <scrollbox
        height={4}
        scrollbarOptions={{ visible: false }}
        ref={(value: ScrollBoxRenderable) => {
          scroll = value
          Semantics.bind(() => ({ role: "region", label: "Conversation" }))(value)
        }}
      >
        <For each={Array.from({ length: 10 }, (_, index) => `line ${index}`)}>{(line) => <text>{line}</text>}</For>
      </scrollbox>
    ),
    { width: 40, height: 10 },
  )
  await app.renderOnce()
  const bar = () => {
    const [region, scrollbar] = build(app.renderer).root.children!
    expect(scrollbar!.controls).toEqual([region!.key!])
    return scrollbar!
  }
  expect(bar()).toMatchObject({ role: "scrollbar", label: "Conversation", num: 0, min: 0, max: 6 })
  bar().onAction!({ key: bar().key!, name: "scroll_down" })
  await app.renderOnce()
  expect(scroll!.scrollTop).toBe(4)
  expect(bar().num).toBe(4)
  app.renderer.destroy()
})
