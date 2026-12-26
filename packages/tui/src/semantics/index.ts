import { CliRenderEvents, type CliRenderer } from "@opentui/core"
import { Client, TreeError, type Action } from "osc508"
import { build, type Built } from "./tree"

export { Semantics, type Definition } from "./annotate"
export { spoken } from "./spoken"

/** Trees are built at most this often, in milliseconds. Frames come at up to 60 a second, and a reader needs fewer. */
const interval = 100

const sessions = new WeakMap<CliRenderer, ReturnType<typeof create>>()

/**
 * Describes the interface to the terminal as a tree of controls (OSC 508), for screen readers and agents. It does
 * nothing unless the terminal says something wants the tree.
 */
export function start(renderer: CliRenderer) {
  // Not for tests and other renderers that draw somewhere other than a terminal.
  if (!renderer.isTerminal) return undefined
  const session = create(renderer)
  sessions.set(renderer, session)
  return session
}

/** Ends the session, if there is one, before the renderer hands the terminal to another program. */
export async function suspend(renderer: CliRenderer) {
  await sessions.get(renderer)?.suspend()
}

export function resume(renderer: CliRenderer) {
  sessions.get(renderer)?.resume()
}

/**
 * Has screen readers say something that isn't the focus, such as a finished reply. It does nothing unless the terminal
 * says something wants the tree.
 */
export function announce(renderer: CliRenderer, text: string) {
  sessions.get(renderer)?.announce(text)
}

/** Ends the session, reading the terminal's last replies so that they don't reach the shell (§6.6). */
export async function close(renderer: CliRenderer) {
  await sessions.get(renderer)?.close()
}

function create(renderer: CliRenderer) {
  // Writes go in the renderer's own output queue, after the frame they describe.
  let writing = 0
  const write = (data: string) => {
    writing++
    void renderer.writeToTerminal(data).finally(() => {
      writing--
      if (writing === 0 && dirty) schedule()
    })
  }

  let built: Built | undefined
  let dirty = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let last = 0
  const publish = () => {
    timer = undefined
    // A slow link is still sending the last tree. Only the newest one is worth sending.
    if (writing > 0) return
    dirty = false
    last = performance.now()
    if (renderer.isDestroyed || !client.wanted) return
    built = build(renderer)
    try {
      client.publish(built.tree)
    } catch (error) {
      // The terminal keeps the last tree it could take.
      if (!(error instanceof TreeError)) throw error
    }
  }
  const schedule = () => {
    dirty = true
    if (timer || !client.wanted) return
    timer = setTimeout(publish, Math.max(0, interval - (performance.now() - last)))
  }

  const act = (action: Action) => {
    if (renderer.isDestroyed) return
    built?.handlers.get(action.key)?.(action)
    renderer.requestRender()
  }

  // OpenTUI hands the terminal's replies, demands and actions to the input handler below, text actions included.
  // Inside a multiplexer, the multiplexer must pass OSC 508 through (§10.2).
  // OpenTUI sends its own device attributes requests and takes their answers, so it fences the queries.
  const client = new Client({
    name: "OpenCode",
    write,
    textActions: true,
    fence: (query) => renderer.fenceTerminal(query),
    onDemand: () => queueMicrotask(publish),
    onAction: (action) => queueMicrotask(() => act(action)),
  })
  const receive = (sequence: string) => client.feed(sequence)
  renderer.prependInputHandler(receive)
  renderer.on(CliRenderEvents.FRAME, schedule)
  client.start()

  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    clearTimeout(timer)
    renderer.off(CliRenderEvents.FRAME, schedule)
    await client.close()
    renderer.removeInputHandler(receive)
  }
  renderer.once(CliRenderEvents.DESTROY, () => void close())

  return {
    close,
    announce: (text: string) => client.announce(text),
    suspend: () => client.suspend(),
    resume: () => client.resume(),
  }
}

export * as TuiSemantics from "./index"
