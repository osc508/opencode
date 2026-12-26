import { RendererControlState, type CliRenderer } from "@opentui/core"
import { TuiSemantics } from "../semantics"

type TitleRenderer = Pick<CliRenderer, "isDestroyed" | "controlState" | "setTerminalTitle">

// OpenTUI rejects terminal control from suspend() until resume() completes, e.g. while $EDITOR runs.
export function setTerminalTitle(renderer: TitleRenderer, title: string) {
  if (renderer.isDestroyed || renderer.controlState === RendererControlState.EXPLICIT_SUSPENDED) return
  renderer.setTerminalTitle(title.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " "))
}

export function destroyRenderer(renderer: TitleRenderer & Pick<CliRenderer, "destroy">) {
  if (renderer.isDestroyed) return
  setTerminalTitle(renderer, "")
  renderer.destroy()
}

/** Destroys the renderer once the terminal has nothing left to say to it, for an exit the user asked for. */
export async function closeRenderer(renderer: CliRenderer) {
  if (renderer.isDestroyed) return
  await TuiSemantics.close(renderer)
  destroyRenderer(renderer)
}

/** Suspends the renderer, ending the semantic tree session first, before another program takes the terminal. */
export async function suspendRenderer(renderer: CliRenderer) {
  await TuiSemantics.suspend(renderer)
  await renderer.suspend()
}

export async function resumeRenderer(renderer: CliRenderer) {
  await renderer.resume()
  TuiSemantics.resume(renderer)
}
