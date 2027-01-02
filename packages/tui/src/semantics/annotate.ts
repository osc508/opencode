import type { Renderable } from "@opentui/core"
import type { Action, Element } from "osc508"

/**
 * How a renderable describes itself to screen readers and agents. Renderables without one are described from what
 * they are: text, text fields, and boxes that react to clicks.
 */
export type Definition = Omit<Element, "children" | "key"> & {
  /** Stays the same while the renderable shows the same thing. Its number, if left out. */
  key?: string
  /**
   * "none" leaves out what's inside. "label" makes the text inside the label, unless there's one already. "text" is for
   * something to read that also reacts to clicks, such as a message: what's inside isn't one long button.
   */
  contents?: "none" | "label" | "text"
  /**
   * What's scrolled out of view is described too, without a place on the screen. A screen reader can then read a text
   * that's longer than the screen, and stays where it is when more text pushes that off the screen.
   */
  scrolledOut?: boolean
  /** There's more above than what it has now, such as the older part of a session that isn't loaded yet. */
  more?: boolean
  /**
   * A screen reader got to something in it that wasn't all in view, or that's at the top while there's more above. By now
   * that's in view. `show` scrolls there again, in case what's loaded pushes it away.
   */
  onReached?: (show: () => void) => void
  focused?: boolean
  /**
   * The current item of a list. While the user types in a text field, the field keeps the focus and names this as its
   * active item, so that a screen reader echoes what's typed. Otherwise this has the focus.
   */
  current?: boolean
  /**
   * The user went to the current item, and hasn't typed or moved the caret since. It then has the focus instead of the
   * field, because VoiceOver only leaves an item when the focus does.
   */
  visited?: boolean
  /** What to do about the actions listed. Without it, they're left out. */
  act?: (action: Action) => void
  /** The rest of the screen can't be used while this is there. */
  modal?: boolean
}

const symbol = Symbol.for("opencode.osc508.semantics")
type Annotated = Renderable & { [symbol]?: () => Definition | undefined }

const bind = (definition: () => Definition | undefined) => (renderable: Renderable) => {
  Object.defineProperty(renderable, symbol, { value: definition, configurable: true })
}

const read = (renderable: Renderable) => (renderable as Annotated)[symbol]?.()

export const Semantics = { bind, read }
