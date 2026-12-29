import { CliRenderEvents, type CliRenderer } from "@opentui/core"
import { Client, TreeError, type Action } from "osc508"
import { build, type Built } from "./tree"

export { Semantics, type Definition } from "./annotate"
export { spoken } from "./spoken"

/** Trees are built at most this often, in milliseconds. Frames come at up to 60 a second, and a reader needs fewer. */
const interval = 100

/** Something to say waits until nobody has typed for this long, in milliseconds. VoiceOver drops it at a key press. */
const quiet = 1500

/** Terminals cut off what they're asked to say at this many bytes (§13). */
const maxSpoken = 1024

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
 * Has screen readers say a finished reply, once the user stops typing. Of one that's too long to say in one go, they
 * only say that it's finished, and the user reads it in the conversation at their own pace. It does nothing unless the
 * terminal says something wants the tree.
 */
export function announceReply(renderer: CliRenderer, text: string) {
  sessions
    .get(renderer)
    ?.announce(
      Buffer.byteLength(text) <= maxSpoken ? text : "Reply finished. It's long, so it's in the conversation to read.",
    )
}

let used = false

/** Was a screen reader, or something else that wants the tree, there when the interface closed? */
export const wasUsed = () => used

/** Ends the session, reading the terminal's last replies so that they don't reach the shell (§6.6). */
export async function close(renderer: CliRenderer) {
  await sessions.get(renderer)?.close()
}

/** Input that isn't a key press: the mouse, the window's focus, and the terminal's answers. */
const report = /^\x1b(?:\[(?:<|M|I$|O$|\?)|\]|P|_)/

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
  let typed = -Infinity
  let waiting: ReturnType<typeof setTimeout> | undefined
  const receive = (sequence: string) => {
    if (client.feed(sequence)) return true
    if (!report.test(sequence)) typed = performance.now()
    return false
  }
  // Only the newest reply is worth saying. The others are in the conversation.
  const announce = (text: string) => {
    clearTimeout(waiting)
    const left = quiet - (performance.now() - typed)
    if (left > 0) waiting = setTimeout(() => announce(text), left)
    else client.announce(text)
  }
  renderer.prependInputHandler(receive)
  renderer.on(CliRenderEvents.FRAME, schedule)
  client.start()

  let closed = false
  const close = async () => {
    if (closed) return
    closed = true
    used = client.wanted
    clearTimeout(timer)
    clearTimeout(waiting)
    renderer.off(CliRenderEvents.FRAME, schedule)
    await client.close()
    renderer.removeInputHandler(receive)
  }
  renderer.once(CliRenderEvents.DESTROY, () => void close())

  return {
    close,
    announce,
    suspend: () => client.suspend(),
    resume: () => client.resume(),
  }
}

export * as TuiSemantics from "./index"
