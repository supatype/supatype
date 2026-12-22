import type { BlockPath } from "@supatype/client/bindings"
import { DragSession, type Point } from "./drag.js"
import { blockAt, blockLocation, findBlock } from "./markers.js"
import { createOverlay, type Overlay } from "./overlay.js"

/** What the editor reports as the person works on the page. The bridge turns each into a message for Studio. */
export interface BlockActions {
  select(field: string, path: BlockPath): void
  move(field: string, from: BlockPath, to: BlockPath): void
  duplicate(field: string, path: BlockPath): void
  remove(field: string, path: BlockPath): void
  add(field: string, at: BlockPath): void
}

/** The edit chrome over the page, and what the person does with it, from `start` until `destroy`. */
export class Editor {
  private selected: Element | null = null
  private hovered: Element | null = null
  private drag: DragSession | null = null
  private frame = 0
  private readonly overlay: Overlay
  private readonly observer = new MutationObserver(() => this.schedule())

  constructor(private readonly actions: BlockActions) {
    this.overlay = createOverlay({
      ...actions,
      dragStart: (field, path, at) => this.startDrag(field, path, at),
    })
    this.observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true })
    document.addEventListener("click", this.onClick, true)
    document.addEventListener("mouseover", this.onOver)
    window.addEventListener("scroll", this.onMoved, { capture: true, passive: true })
    window.addEventListener("resize", this.onMoved)
  }

  /** Highlight `block`, or clear the highlight with null. */
  setSelected(block: Element | null): void {
    this.selected = block
    this.refresh()
  }

  /** Draw the chrome again, now. A drag in progress keeps its chrome, or redrawing would cancel it. */
  refresh(): void {
    if (this.selected !== null && !this.selected.isConnected) this.selected = null
    if (this.hovered !== null && !this.hovered.isConnected) this.hovered = null
    if (this.drag === null) this.overlay.render({ selected: this.selected, hovered: this.hovered })
  }

  /** Remove every listener and all the chrome. */
  destroy(): void {
    this.drag?.cancel()
    this.observer.disconnect()
    cancelAnimationFrame(this.frame)
    document.removeEventListener("click", this.onClick, true)
    document.removeEventListener("mouseover", this.onOver)
    window.removeEventListener("scroll", this.onMoved, { capture: true })
    window.removeEventListener("resize", this.onMoved)
    this.overlay.destroy()
  }

  private schedule(): void {
    if (this.frame === 0) this.frame = requestAnimationFrame(() => { this.frame = 0; this.refresh() })
  }

  private readonly onMoved = (): void => this.schedule()

  /** An event the chrome itself raised: the page sees the overlay's host, not what is inside it. */
  private ownEvent(event: Event): boolean {
    return event.target === this.overlay.host
  }

  private readonly onClick = (event: MouseEvent): void => {
    const block = this.ownEvent(event) ? null : blockAt(event.target)
    const where = block === null ? null : blockLocation(block)
    if (block === null || where === null) return
    event.preventDefault()
    this.selected = block
    this.refresh()
    this.actions.select(where.field, where.path)
  }

  private readonly onOver = (event: MouseEvent): void => {
    if (this.ownEvent(event)) return
    this.hovered = blockAt(event.target)
    this.refresh()
  }

  /** Follow a press on a block's handle until it is let go. The rest of the chrome holds still meanwhile, so the handle keeps the pointer. */
  private startDrag(field: string, path: BlockPath, at: Point): void {
    const source = findBlock(field, path)
    if (source === null) return
    this.drag?.cancel()
    this.drag = new DragSession(source, { field, path }, at, {
      draw: (view) => this.overlay.drawDrag(view),
      move: (blocks, from, to) => this.actions.move(blocks, from, to),
      done: () => {
        this.drag = null
        this.refresh()
      },
    })
  }
}

/** Draw the edit chrome over the page and report what the person does with it, until destroyed. */
export function startEditor(actions: BlockActions): Editor {
  return new Editor(actions)
}
