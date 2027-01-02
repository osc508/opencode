/** @jsxImportSource @opentui/solid */
import { InputRenderable, SyntaxStyle, type ScrollBoxRenderable } from "@opentui/core"
import { testRender, useRenderer } from "@opentui/solid"
import { expect, test } from "bun:test"
import { format } from "osc508"
import { createSignal, For, Show, type JSX } from "solid-js"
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
      '    text "Goodbye" [scroll_into_view]',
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

/** A conversation over a message box that has the focus, and what's in it. */
async function conversation(children: () => JSX.Element, height = 4) {
  let scroll: ScrollBoxRenderable | undefined
  let field: InputRenderable | undefined
  const app = await testRender(
    () => (
      <box>
        <scrollbox
          height={height}
          stickyScroll
          stickyStart="bottom"
          ref={(value: ScrollBoxRenderable) => {
            scroll = value
            Semantics.bind(() => ({ role: "region", label: "Conversation", scrolledOut: true }))(value)
          }}
        >
          {children()}
        </scrollbox>
        <input
          ref={(value: InputRenderable) => {
            field = value
            value.focus()
          }}
        />
      </box>
    ),
    { width: 40, height: height + 2 },
  )
  await app.renderOnce()
  await app.renderOnce()
  const parts = () => build(app.renderer).root.children![0]!.children!
  return {
    app,
    scroll: scroll!,
    field: field!,
    parts,
    offered: () => parts().map((part) => part.actions?.includes("scroll_into_view") ?? false),
    show: async (index: number) => {
      const element = parts()[index]!
      element.onAction?.({ key: element.key!, name: "scroll_into_view" })
      await app.renderOnce()
    },
  }
}

test("scrolls what a screen reader gets to into view, and leaves the focus and the typed text alone", async () => {
  const lines = Array.from({ length: 12 }, (_, index) => `line ${index}`)
  const { app, scroll, field, parts, offered, show } = await conversation(() => (
    <For each={lines}>{(line) => <text>{line}</text>}</For>
  ))
  field.setText("half a question")
  await app.renderOnce()
  const keys = parts().map((part) => part.key)
  expect(scroll.scrollTop).toBe(8)
  for (const index of [...lines.keys()].toReversed().concat([...lines.keys()])) {
    const [before, wasOffered] = [scroll.scrollTop, offered()[index]]
    await show(index)
    // Only as far as it takes.
    expect(scroll.scrollTop).toBe(Math.max(index - 3, Math.min(index, before)))
    expect(scroll.scrollTop !== before).toBe(wasOffered!)
    expect(offered()).toEqual(lines.map((_, line) => line < scroll.scrollTop || line >= scroll.scrollTop + 4))
    expect(parts()[index]!.bounds).toMatchObject({ row: index - scroll.scrollTop, rows: 1 })
  }
  expect(parts().map((part) => part.key)).toEqual(keys)
  expect(field.focused).toBe(true)
  expect(field.plainText).toBe("half a question")
  expect(build(app.renderer).focus).toBe(`r${field.num}`)
  // Two before the next frame.
  const [first, second] = [parts()[0]!, parts()[1]!]
  first.onAction!({ key: first.key!, name: "scroll_into_view" })
  second.onAction!({ key: second.key!, name: "scroll_into_view" })
  await app.renderOnce()
  expect(scroll.scrollTop).toBe(0)
  app.renderer.destroy()
})

test("keeps what a screen reader scrolled to in place while a reply gets longer", async () => {
  const [lines, setLines] = createSignal(Array.from({ length: 12 }, (_, index) => `line ${index}`))
  const { app, scroll, show } = await conversation(() => <For each={lines()}>{(line) => <text>{line}</text>}</For>)
  const grow = async () => {
    setLines((old) => [...old, `line ${old.length}`])
    await app.renderOnce()
  }
  await grow()
  expect(scroll.scrollTop).toBe(9)
  await show(8)
  expect(scroll.scrollTop).toBe(8)
  await grow()
  expect(scroll.scrollTop).toBe(8)
  // At the end again, it follows the reply again.
  await show(13)
  await grow()
  expect(scroll.scrollTop).toBe(11)
  app.renderer.destroy()
})

test("shows the top of code that's taller than the view", async () => {
  const code = Array.from({ length: 7 }, (_, index) => `run ${index}`).join("\n")
  const { app, scroll, parts, show } = await conversation(() => (
    <>
      <text>before</text>
      <code content={code} syntaxStyle={SyntaxStyle.create(useRenderer().nativeScene)} />
      <text>after</text>
    </>
  ))
  expect(scroll.scrollTop).toBe(5)
  expect(parts()[1]).toMatchObject({ role: "code", actions: ["scroll_into_view"] })
  await show(1)
  expect(scroll.scrollTop).toBe(1)
  await show(1)
  expect(scroll.scrollTop).toBe(1)
  app.renderer.destroy()
})

test("scrolls to each piece of a text that's too long for one element", async () => {
  // Lines that wrap, with letters that are two cells wide, and a paragraph in between.
  const text = Array.from({ length: 300 }, (_, index) => `${index} naïve 漢字 ${"word ".repeat(index % 17)}`).join("\n")
  const { app, scroll, parts, offered, show } = await conversation(() => <text wrapMode="word">{text}</text>)
  const pieces = parts().map((part) => part.label!)
  expect(pieces.length).toBeGreaterThan(2)
  for (const index of [...pieces.keys()].toReversed()) {
    await show(index)
    expect(offered().filter((offer) => !offer).length).toBeLessThanOrEqual(1)
    // It starts in the first row, unless all of it is at the end.
    const shown = app
      .captureCharFrame()
      .split("\n")
      .slice(0, 4)
      .map((line) => line.trim())
    const start = shown.findIndex((line) => line.length > 0 && pieces[index]!.startsWith(line.slice(0, 8)))
    expect(start).toBe(index === pieces.length - 1 ? Math.max(0, start) : 0)
    expect(parts()[index]!.bounds).toBeDefined()
  }
  expect(scroll.scrollTop).toBe(0)
  app.renderer.destroy()
})

test("scrolls every box that something is in", async () => {
  let inner: ScrollBoxRenderable | undefined
  const { app, scroll, show, parts } = await conversation(() => (
    <>
      <scrollbox height={3} ref={(value: ScrollBoxRenderable) => (inner = value)}>
        <For each={Array.from({ length: 9 }, (_, index) => `output ${index}`)}>{(line) => <text>{line}</text>}</For>
      </scrollbox>
      <For each={Array.from({ length: 9 }, (_, index) => `line ${index}`)}>{(line) => <text>{line}</text>}</For>
    </>
  ))
  expect(scroll.scrollTop).toBe(8)
  await show(7)
  expect([inner!.scrollTop, scroll.scrollTop]).toEqual([5, 2])
  expect(parts()[7]!.bounds).toMatchObject({ row: 0, rows: 1 })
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

test("describes what's nearest to the view of a conversation that's too long for a terminal", async () => {
  // Each has a group of its own, as messages do, and every tenth is long.
  const lines = Array.from({ length: 2400 }, (_, index) => `line ${index}${index % 10 ? "" : ' é"'.repeat(200)}`)
  const { app, scroll, parts } = await conversation(() => (
    <For each={lines}>
      {(line) => (
        <box ref={Semantics.bind(() => ({ role: "group", label: "You" }))}>
          <text wrapMode="none">{line}</text>
        </box>
      )}
    </For>
  ))
  for (const top of [2396, 1200, 0, 1200]) {
    scroll.scrollTop = top
    await app.renderOnce()
    const tree = build(app.renderer)
    const shown = parts().map((part) => Number(/\d+/.exec(part.children![0]!.label!)![0]))
    // Nothing is left out in between, and there's as much as possible on each side.
    expect(shown).toEqual(shown.map((_, index) => shown[0]! + index))
    expect(shown[0]!).toBeLessThanOrEqual(Math.max(0, top - 100))
    expect(shown.at(-1)!).toBeGreaterThanOrEqual(Math.min(2399, top + 100))
    const compiled = JSON.stringify(tree, (key, value) => (key === "onAction" ? undefined : value))
    expect(Buffer.byteLength(compiled)).toBeLessThan(256 * 1024)
    const count = (element: typeof tree.root): number =>
      1 + (element.children ?? []).reduce((sum, child) => sum + count(child), 0)
    expect(count(tree.root)).toBeLessThan(2000)
  }
  app.renderer.destroy()
})

test("describes the pieces of a very long text that are nearest to the view", async () => {
  const text = Array.from({ length: 9000 }, (_, index) => `row ${index} of it`).join("\n")
  const { app, scroll, parts } = await conversation(() => <text>{text}</text>)
  scroll.scrollTop = 4500
  await app.renderOnce()
  const shown = parts().map((part) => part.label!)
  const at = shown.findIndex((label) => label.includes("row 4500 of it"))
  expect(at).toBeGreaterThan(10)
  expect(shown.length - at).toBeGreaterThan(10)
  expect(Buffer.byteLength(shown.join(""))).toBeLessThan(170_000)
  // Its first piece can have been left out, and each of the others is still the same one.
  const key = parts()[at]!.key
  scroll.scrollTop = 4400
  await app.renderOnce()
  expect(parts().find((part) => part.label!.includes("row 4500 of it"))!.key).toBe(key)
  app.renderer.destroy()
})
