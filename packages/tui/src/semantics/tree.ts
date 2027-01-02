import {
  CodeRenderable,
  EditBufferRenderable,
  InputRenderable,
  MarkdownRenderable,
  Renderable,
  ScrollBoxRenderable,
  TextareaRenderable,
  TextBufferRenderable,
  type CliRenderer,
} from "@opentui/core"
import { SimulationSemantics } from "@opencode/simulation/frontend/semantics"
import {
  caret,
  connectList,
  splitText,
  stringIndex,
  unionBounds,
  type Action,
  type Bounds,
  type Element,
  type Tree,
} from "osc508"
import { stringWidth } from "../util/string-width"
import { Semantics, type Definition } from "./annotate"

type Rect = { x: number; y: number; width: number; height: number }
/** What the renderables around one mean for it. */
type Context = {
  clip: Rect
  boxes: readonly ScrollBoxRenderable[]
  scrolledOut?: boolean
  reading?: boolean
  /** What to do about the scrolled box that it's in. */
  scrolled?: Pick<Definition, "more" | "onReached">
}

/**
 * At most this much is described of what's scrolled out above the view, and as much below it, nearest first. A terminal
 * takes 2000 elements and 256 KiB in all (§13), and keeps showing the last tree if there's more, so this leaves room for
 * the rest of the screen. It moves along with the view, so a screen reader gets to everything in the end.
 */
const maxOut = { elements: 700, bytes: 80_000 }

/** About what an element takes in a message without its text, in bytes. */
const elementSize = 120

/** Terminals take no more of an element's value than this (§13). */
const maxValue = 16 * 1024

/** Text with nothing to read in it, such as borders, bullets and spinner frames. */
const decoration = /^[^\p{L}\p{N}]*$/u

/** What people scroll to read, rather than to choose from. */
const readable = new Set(["region", "document", "log", "article"])

/** Describes what's on screen. */
export function build(renderer: CliRenderer): Tree {
  const rows = new WeakMap<Element, number>()
  const modals: Element[] = []
  const fields = new Map<string, Element>()
  let focus: string | undefined
  let current: Element | undefined
  let visited = false

  // Two elements with the same key would keep the tree from being sent.
  const keys = new Set<string>()
  const unique = (key: string) => {
    let free = key
    for (let n = 2; keys.has(free); n++) free = `${key}#${n}`
    keys.add(free)
    return free
  }

  const out = { above: { elements: 0, bytes: 0 }, below: { elements: 0, bytes: 0 } }
  const outOf = (part: Rect, clip: Rect) => (part.y >= clip.y + clip.height ? out.below : out.above)
  const full = (side: typeof out.above) => side.elements >= maxOut.elements || side.bytes >= maxOut.bytes
  /** Whether there's room left to describe some text that's out of view, which then takes it. */
  const fits = (part: Rect, clip: Rect, text: string) => {
    if (overlaps(part, clip)) return true
    const side = outOf(part, clip)
    const bytes = elementSize + Math.min(maxValue, Buffer.byteLength(JSON.stringify(text)))
    // Once something is left out, so is all that's further away. Otherwise a reader would skip it without knowing.
    if (full(side) || side.bytes + bytes > maxOut.bytes) {
      side.bytes = maxOut.bytes
      return false
    }
    side.elements += 1
    side.bytes += bytes
    return true
  }
  const visit = (renderable: Renderable, context: Context): Element[] => {
    const clip = context.clip
    if (!renderable.visible || renderable.isDestroyed) return []
    const box = rect(renderable)
    if (box.width <= 0 || box.height <= 0) return []
    const inView = overlaps(box, clip)
    if (!inView && (!context.scrolledOut || full(outOf(box, clip)))) return []
    // Where it is on screen, so that the terminal can show what a screen reader is reading.
    const bounds = toBounds(intersect(box, clip))
    const definition = Semantics.read(renderable) ?? simulation(renderer, renderable)
    const key = unique(definition?.key ?? `r${renderable.num}`)
    const inner: Context = {
      clip: renderable instanceof ScrollBoxRenderable ? intersect(clip, rect(renderable.viewport)) : clip,
      boxes: renderable instanceof ScrollBoxRenderable ? [renderable, ...context.boxes] : context.boxes,
      scrolledOut: context.scrolledOut || definition?.scrolledOut,
      scrolled: definition?.scrolledOut ? definition : context.scrolled,
      // A click needs a place on the screen, so what's out of view is there to read only.
      reading:
        !inView || context.reading || definition?.contents === "text" || renderable instanceof MarkdownRenderable,
    }
    // A Markdown document reuses its blocks' renderables as it changes, so their order isn't the reading order.
    const order =
      renderable instanceof MarkdownRenderable ? renderable.getChildrenSortedByPrimaryAxis() : renderable.getChildren()
    // What's nearest to the view goes first, up from it and then down, so it's the furthest that's left out.
    const children = () => {
      if (!inner.scrolledOut) return merge(order.flatMap((child) => visit(child, inner)))
      const below = order.findIndex((child) => child.screenY >= inner.clip.y + inner.clip.height)
      const split = below < 0 ? order.length : below
      const upTo = order
        .slice(0, split)
        .reduceRight<Element[][]>((after, child) => [visit(child, inner), ...after], [])
        .flat()
      return merge([...upTo, ...order.slice(split).flatMap((child) => visit(child, inner))])
    }

    const field = renderable instanceof EditBufferRenderable ? renderable : undefined
    if (field && !definition) {
      if (field.focused) focus = key
      const element = { ...textField(field, key), bounds }
      fields.set(key, element)
      return [element]
    }

    if (definition) {
      const {
        contents,
        focused,
        current: isCurrent,
        visited: isVisited,
        modal,
        scrolledOut: _,
        more: _more,
        onReached: _onReached,
        ...described
      } = definition
      const act = definition.act ?? (field && ((action: Action) => editText(field, action)))
      const base = field ? textField(field, key) : undefined
      const inside = contents === "none" ? [] : children()
      if (!inView) {
        const side = outOf(box, clip)
        // A group whose contents are all left out would sound like an empty one.
        if (inside.length === 0 && contents !== "none" && full(side)) return []
        side.elements += 1
        side.bytes += elementSize
      }
      // A list that's shown in full says where each choice is in it, such as "2 of 3".
      if (
        described.role === "listbox" &&
        inside.length === renderable.getChildren().length &&
        inside.every((child) => child.role === "option" && child.pos === undefined)
      )
        for (const [index, child] of inside.entries()) Object.assign(child, { pos: index + 1, size: inside.length })
      // A dialog is named after its title, which is the first text in it.
      const title = described.role === "dialog" ? firstText(inside) : undefined
      const label = described.label?.trim() || (contents === "label" ? textOf(inside) : title)
      const element: Element = {
        bounds,
        ...base,
        ...described,
        key,
        label,
        children: contents === "label" ? [] : inside,
        actions: act ? (described.actions ?? base?.actions) : undefined,
        onAction: act,
      }
      if (focused ?? field?.focused) focus = key
      if (field) fields.set(key, element)
      if (isCurrent) {
        current = element
        visited = isVisited ?? false
      }
      if (modal) modals.push(element)
      return renderable instanceof ScrollBoxRenderable ? [element, ...scrollbars(renderable, key, element)] : [element]
    }

    // What's to read and isn't all on the screen can be scrolled there. Nothing else changes, such as the focus: this is
    // how a screen reader shows what its own cursor is on.
    const scrollable = (part: Rect): Pick<Element, "actions" | "onAction"> => {
      if (!context.scrolledOut) return {}
      // Near the top of what's loaded, getting to what's in view already asks for what's above too.
      const scrollBox = context.boxes[0]
      const nearTop = context.scrolled?.more && scrollBox && scrollBox.scrollTop <= scrollBox.viewport.height
      if (!nearTop && part.y >= clip.y && part.y + part.height <= clip.y + clip.height) return {}
      const show = () => scrollIntoView(renderable, context.boxes, part.y - box.y, part.height)
      return {
        actions: ["scroll_into_view"],
        onAction: () => {
          show()
          context.scrolled?.onReached?.(show)
        },
      }
    }

    if (renderable instanceof CodeRenderable) {
      if (!fits(box, clip, renderable.content)) return []
      return [
        {
          key,
          role: "code",
          label: renderable.filetype ? `${renderable.filetype} code` : "Code",
          value: renderable.content,
          bounds,
          ...scrollable(box),
        },
      ]
    }

    if (renderable instanceof TextBufferRenderable && renderable.getChildrenCount() === 0) {
      const text = renderable.plainText.trim()
      if (decoration.test(text)) return []
      if (!inner.reading && clickable(renderable) && text.length <= 200) {
        return [
          { key, role: "button", label: text, actions: ["click"], onAction: () => click(renderer, renderable), bounds },
        ]
      }
      const parts = splitText(text)
      const places = parts.length > 1 ? placesOf(renderable, parts) : [box]
      const shown = new Set<number>()
      const take = (index: number) => {
        if (fits(places[index]!, clip, parts[index]!)) shown.add(index)
      }
      const below = places.findIndex((place) => place.y >= clip.y + clip.height)
      const split = below < 0 ? parts.length : below
      for (let index = split - 1; index >= 0; index--) take(index)
      for (let index = split; index < parts.length; index++) take(index)
      return parts.flatMap((part, index) => {
        if (!shown.has(index)) return []
        const element: Element = {
          key: index === 0 ? key : `${key}:${index}`,
          role: "text",
          label: part,
          bounds: toBounds(intersect(places[index]!, clip)),
          ...scrollable(places[index]!),
        }
        if (renderable.height === 1) rows.set(element, box.y)
        return [element]
      })
    }

    const inside = children()
    if (renderable instanceof ScrollBoxRenderable) return [...inside, ...scrollbars(renderable, key)]
    if (
      !inner.reading &&
      clickable(renderable) &&
      inside.length > 0 &&
      inside.every((child) => child.role === "text")
    ) {
      const label = textOf(inside)
      if (label.length <= 200) {
        return [{ key, role: "button", label, actions: ["click"], onAction: () => click(renderer, renderable), bounds }]
      }
    }
    return inside
  }

  /**
   * How far down a box is, next to what it scrolls. A conversation and the like say so without a bar on screen too, as
   * the keys scroll them. In a list, each item already says where it is.
   */
  const scrollbars = (box: ScrollBoxRenderable, key: string, scrolled?: Element): Element[] =>
    (["vertical", "horizontal"] as const).flatMap((orientation) => {
      const vertical = orientation === "vertical"
      const bar = vertical ? box.verticalScrollBar : box.horizontalScrollBar
      const size = vertical ? box.viewport.height : box.viewport.width
      const max = (vertical ? box.scrollHeight : box.scrollWidth) - size
      if (max <= 0 || !(bar.visible || (vertical && readable.has(scrolled?.role ?? "")))) return []
      const scroll = (direction: number) => box.scrollBy(vertical ? direction * size : { x: direction * size, y: 0 })
      return [
        {
          key: unique(`${key}:${orientation}`),
          role: "scrollbar",
          label: scrolled?.label ?? "Scroll",
          num: Math.min(max, Math.round(vertical ? box.scrollTop : box.scrollLeft)),
          min: 0,
          max,
          orientation: vertical ? undefined : orientation,
          controls: scrolled ? [key] : undefined,
          actions: ["scroll_up", "scroll_down"],
          onAction: (action) => scroll(action.name === "scroll_up" ? -1 : 1),
        },
      ]
    })

  /** Runs of one-line text on the same row are one line to a reader, as they are to the eye. */
  const merge = (elements: Element[]) =>
    elements.reduce<Element[]>((merged, element) => {
      const last = merged.at(-1)
      const row = rows.get(element)
      if (!last || row === undefined || rows.get(last) !== row || last.role !== "text" || element.role !== "text")
        return [...merged, element]
      const joined: Element = {
        ...last,
        label: `${last.label} ${element.label}`,
        bounds: unionBounds(last.bounds, element.bounds),
      }
      rows.set(joined, row)
      return [...merged.slice(0, -1), joined]
    }, [])

  const screen = { x: 0, y: 0, width: renderer.width, height: renderer.height }
  const root: Element = {
    key: "opencode",
    role: "group",
    label: "OpenCode",
    bounds: toBounds(screen),
    children: visit(renderer.root, { clip: screen, boxes: [] }),
  }
  const focused = renderer.currentFocusedRenderable
  if (focused && !focus) focus = `r${focused.num}`

  // While a dialog is open, only what's in it can be used, as with a mouse and keyboard.
  const modal = modals.at(-1)
  if (modal) {
    const inModal = new Set<string>()
    const mark = (element: Element) => {
      if (element.key) inModal.add(element.key)
      element.children?.forEach(mark)
    }
    mark(modal)
    if (current && !inModal.has(current.key!)) current = undefined
    root.children = root.children?.map(function strip(element): Element {
      if (element === modal) return element
      return { ...element, actions: undefined, children: element.children?.map(strip) }
    })
    if (!focus || !inModal.has(focus)) focus = current?.key ?? modal.key
  }

  if (current) {
    const field = focus === undefined ? undefined : fields.get(focus)
    if (field) {
      const list = listOf(modal ?? root, current)
      focus = connectList(field, list, { current: current.key, atItem: visited })
    } else focus = current.key
  }
  return { root, focus }
}

/** The list an item is in. */
function listOf(element: Element, item: Element, list?: Element): Element | undefined {
  if (element === item) return list
  const inner = element.role === "listbox" ? element : list
  for (const child of element.children ?? []) {
    const found = listOf(child, item, inner)
    if (found) return found
  }
  return undefined
}

function textField(field: EditBufferRenderable, key: string): Element {
  const value = field.plainText
  const placeholder = field instanceof TextareaRenderable ? field.placeholder : undefined
  return {
    key,
    role: "textbox",
    label: "Text",
    value,
    placeholder: typeof placeholder === "string" ? placeholder : undefined,
    multiline: !(field instanceof InputRenderable),
    selection: caret(value, field.editBuffer.cellOffsetToStringIndex(field.cursorOffset)),
    actions: ["focus", "set_value", "set_selection"],
    onAction: (action) => editText(field, action),
  }
}

/** The actions a text field takes. Its owner can add to them. */
function editText(field: EditBufferRenderable, action: Action) {
  if (action.name === "focus") field.focus()
  if (action.name === "set_value" && action.value !== undefined) {
    field.focus()
    field.setText(action.value)
    field.cursorOffset = field.editBuffer.stringIndexToCellOffset(field.plainText.length)
  }
  if (action.name === "set_selection") {
    field.focus()
    field.cursorOffset = field.editBuffer.stringIndexToCellOffset(stringIndex(field.plainText, action.selection.focus))
  }
}

/** Reads the annotations the simulation harness already has. */
function simulation(renderer: CliRenderer, renderable: Renderable): Definition | undefined {
  const definition = SimulationSemantics.read(renderable)?.()
  if (!definition) return undefined
  const role = definition.role as Element["role"]
  return {
    key: renderable.id,
    role,
    label: definition.label,
    selected: definition.selected,
    disabled: definition.disabled || undefined,
    expanded: definition.expanded,
    focused: definition.focused,
    // Its label is the text inside.
    ...(definition.label && (role === "button" || role === "option") ? { contents: "none" as const } : {}),
    ...((role === "button" || role === "option") && clickable(renderable)
      ? { actions: ["click"], act: () => click(renderer, renderable) }
      : {}),
  }
}

function rect(renderable: Pick<Renderable, "screenX" | "screenY" | "width" | "height">): Rect {
  return { x: renderable.screenX, y: renderable.screenY, width: renderable.width, height: renderable.height }
}

function toBounds(r: Rect): Bounds | undefined {
  return r.width > 0 && r.height > 0 ? { col: r.x, row: r.y, cols: r.width, rows: r.height } : undefined
}

function overlaps(a: Rect, b: Rect) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  return {
    x,
    y,
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y),
  }
}

/** The rows that each part of a long text is on. */
function placesOf(renderable: TextBufferRenderable, parts: readonly string[]): Rect[] {
  const text = renderable.plainText
  const { lineStartCols, lineSources } = renderable.lineInfo
  const rowAt = (index: number) => {
    const before = text.slice(0, index).split("\n")
    const first = lineSources.indexOf(before.length - 1)
    const next = lineSources.findIndex((source) => source >= before.length)
    if (first < 0) return 0
    // A long line is wrapped, and goes on in the rows below.
    const col = lineStartCols[first]! + stringWidth(before.at(-1)!)
    let row = first
    while (row + 1 < (next < 0 ? lineSources.length : next) && lineStartCols[row + 1]! <= col) row++
    return row
  }
  const box = rect(renderable)
  let end = 0
  return parts.map((part) => {
    const start = Math.max(end, text.indexOf(part, end))
    end = start + part.length
    const top = rowAt(start)
    return { ...box, y: box.y + top, height: rowAt(end - 1) - top + 1 }
  })
}

/**
 * Scrolls no further than it takes to show some rows of a renderable, or their top if there are more than fit. The boxes
 * it's in come innermost first.
 */
function scrollIntoView(renderable: Renderable, boxes: readonly ScrollBoxRenderable[], from: number, rows: number) {
  if (renderable.isDestroyed) return
  let top = renderable.screenY + from
  let height = rows
  for (const box of boxes) {
    const view = rect(box.viewport)
    const above = top - view.y
    const below = above + height - view.height
    const before = box.scrollTop
    if (above < 0 || height > view.height) box.scrollBy(above)
    else if (below > 0) box.scrollBy(below)
    top -= box.scrollTop - before
    height = Math.min(height, view.height)
  }
}

/** A title: the first text, or the name of the search field that stands in for one, before any list. */
function firstText(elements: readonly Element[]): string | undefined {
  for (const element of elements) {
    if (element.role === "listbox") return undefined
    if (element.role === "text" || element.role === "searchbox" || element.role === "combobox") return element.label
    const inner = firstText(element.children ?? [])
    if (inner) return inner
  }
  return undefined
}

function textOf(elements: readonly Element[]): string {
  return elements
    .flatMap((element) => [element.label ?? element.value ?? "", textOf(element.children ?? [])])
    .filter(Boolean)
    .join(" ")
}

function clickable(renderable: Renderable) {
  return renderable.hasMouseHandler("up") || renderable.hasMouseHandler("down")
}

/** A cell where a click lands on the renderable, rather than on something drawn over it. */
function hitPoint(renderer: CliRenderer, renderable: Renderable) {
  const contains = (item: Renderable | null | undefined): boolean =>
    Boolean(item) && (item === renderable || contains(item?.parent))
  for (let row = 0; row < renderable.height; row++) {
    for (let col = 0; col < renderable.width; col++) {
      const x = renderable.screenX + col
      const y = renderable.screenY + row
      if (
        x >= 0 &&
        y >= 0 &&
        x < renderer.width &&
        y < renderer.height &&
        contains(Renderable.renderablesByNumber.get(renderer.hitTest(x, y)))
      )
        return { x, y }
    }
  }
  return undefined
}

/** Clicks as the mouse does, so that whatever a click does to focus, hover and selection happens too. */
function click(renderer: CliRenderer, renderable: Renderable) {
  const point = hitPoint(renderer, renderable)
  if (!point) return
  renderer.clearSelection()
  renderer.click(point.x, point.y)
}
