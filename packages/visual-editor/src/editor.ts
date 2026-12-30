import type { BlockPath } from "@supatype/client/bindings"
import { DragSession, type Point } from "./drag.js"
import { blockAt, blockLocation, findBlock, BLOCK_SELECTOR, BLOCKS_SELECTOR, INTERACTIVE } from "./markers.js"
import { createOverlay, isChrome, type Overlay } from "./overlay.js"
import type { EndLine, OverlayView } from "./overlay-plan.js"
import type { Scope } from "./scope.js"
import { plaintextOnlySupported, TextEditing, type TextInput } from "./text.js"

/**
 * Text the page shows inside rich text is edited by the rich text module, which marks it with the
 * first of these; its bars and grips sit in the element marked with the second.
 */
const EDITING = "[data-supatype-editing]"
const RICH_CHROME = "[data-su-richtext-chrome]"

/** What the editor reports as the person works on the page. The bridge turns each into a message for Studio. */
export interface BlockActions {
  select(field: string, path: BlockPath): void
  /** The person clicked the page outside every block. */
  deselect(): void
  move(field: string, from: BlockPath, to: BlockPath): void
  duplicate(field: string, path: BlockPath): void
  remove(field: string, path: BlockPath): void
  /** `line` is given when the person used the line that ends a list. */
  add(field: string, at: BlockPath, line?: EndLine): void
  /** The person typed `text` into a plain text field on the page. */
  input: TextInput
}

/** The edit chrome over the page, and what the person does with it, from `start` until `destroy`. */
export class Editor {
  private selected: Element | null = null
  private pointed: Element | null = null
  private hoveredText: Element | null = null
  private focusedText: Element | null = null
  private hoveredRich = false
  private focusedRich = false
  private pointer: Point | null = null
  private drag: DragSession | null = null
  private frame = 0
  private readonly overlay: Overlay
  private readonly text: TextEditing
  private readonly observer = new MutationObserver(() => this.schedule())
  private readonly listening = new AbortController()

  constructor(
    private readonly actions: BlockActions,
    private readonly scope: Scope,
  ) {
    this.overlay = createOverlay({
      ...actions,
      dragStart: (field, path, at) => this.startDrag(field, path, at),
    })
    this.text = new TextEditing(actions.input, plaintextOnlySupported(), scope)
    this.observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, characterData: true })
    this.listen()
  }

  private listen(): void {
    const { signal } = this.listening
    document.addEventListener("click", this.onClick, { capture: true, signal })
    document.addEventListener("mouseover", this.onOver, { signal })
    document.addEventListener("mousemove", this.onPointer, { signal })
    document.addEventListener("mouseout", this.onPointer, { signal })
    document.addEventListener("focusin", this.onFocus, { signal })
    document.addEventListener("focusout", this.onFocus, { signal })
    window.addEventListener("scroll", this.onMoved, { capture: true, passive: true, signal })
    window.addEventListener("resize", this.onMoved, { signal })
  }

  /** Highlight `block`, or clear the highlight with null. */
  setSelected(block: Element | null): void {
    this.selected = block
    this.refresh()
  }

  /** Highlight the block Studio names, or clear the highlight with a null path. */
  select(field: string, path: BlockPath | null): void {
    this.setSelected(path === null ? null : findBlock(field, path, this.scope.all(BLOCK_SELECTOR)))
  }

  /** Put the caret in a text field, when it is one that can be typed in. */
  focus(element: Element, offset: number | null): void {
    this.text.focus(element, offset)
  }

  /** Studio sent new values: show them, and offer the fields they now match. */
  update(): void {
    this.text.paint()
    this.text.sync()
    this.refresh()
  }

  /** The page is shown `zoom` times smaller than it is: keep the chrome its size. */
  drawnAt(zoom: number): void {
    this.overlay.drawnAt(zoom)
    this.refresh()
  }

  /** Draw the chrome again, now. A drag in progress keeps its chrome, or redrawing would cancel it. */
  refresh(): void {
    if (this.selected !== null && !this.selected.isConnected) this.selected = null
    if (this.pointed !== null && !this.pointed.isConnected) this.pointed = null
    if (this.hoveredText !== null && !this.hoveredText.isConnected) this.hoveredText = null
    if (this.drag === null) this.overlay.render(this.view())
  }

  private view(): OverlayView {
    const quiet = this.hoveredRich || this.focusedRich
    return { selected: this.selected, hovered: this.hoveredRich ? null : this.pointed, hoveredText: this.hoveredText, focusedText: this.focusedText, quiet, pointed: this.pointed, pointer: this.pointer, lists: this.scope.all(BLOCKS_SELECTOR) }
  }

  /** Remove every listener and all the chrome, and give the text fields back as they were. */
  destroy(): void {
    this.drag?.cancel()
    this.text.destroy()
    this.observer.disconnect()
    cancelAnimationFrame(this.frame)
    this.listening.abort()
    this.overlay.destroy()
  }

  private schedule(): void {
    if (this.frame === 0) this.frame = requestAnimationFrame(() => { this.frame = 0; this.text.sync(); this.refresh() })
  }

  private readonly onMoved = (): void => this.schedule()

  /** The block of what is being edited that holds `node`, or null. */
  private blockIn(node: EventTarget | null): Element | null {
    const block = blockAt(node)
    return block !== null && this.scope.holds(block) ? block : null
  }

  /** An event inside rich text or its chrome: the rich text module owns it, so it is neither a block click nor a hover. */
  private richEvent(event: Event): boolean {
    return event.target instanceof Element && event.target.closest(`${EDITING},${RICH_CHROME}`) !== null
  }

  /** A click into a text field being typed in: the caret must land, and only a link around it still needs stopping. */
  private typingClick(event: MouseEvent): boolean {
    const field = this.text.fieldAt(event.target)
    return field !== null && field.closest("a") === null
  }

  /**
   * In a record, a link or control keeps its click. A field being typed in is the exception: the
   * click is for the caret, so a link round it does not follow.
   */
  private leftToPage(event: MouseEvent): boolean {
    if (this.scope.record === null || !(event.target instanceof Element)) return false
    const field = this.text.fieldAt(event.target)
    if (field === null) return event.target.closest(INTERACTIVE) !== null
    if (field.closest(INTERACTIVE) !== null) event.preventDefault()
    return false
  }

  private readonly onClick = (event: MouseEvent): void => {
    if (isChrome(event.target) || this.richEvent(event) || this.leftToPage(event)) return
    const block = this.blockIn(event.target)
    const where = block === null ? null : blockLocation(block)
    if (block === null || where === null) { this.clickedOutside(); return }
    if (!this.typingClick(event)) event.preventDefault()
    this.selected = block
    this.refresh()
    this.actions.select(where.field, where.path)
  }

  /** A click on the page outside every block lets the selected one go, as clicking off a block does in Galley. */
  private clickedOutside(): void {
    if (this.selected === null) return
    this.selected = null
    this.refresh()
    this.actions.deselect()
  }

  private readonly onOver = (event: MouseEvent): void => {
    if (isChrome(event.target)) return
    const rich = this.richEvent(event)
    this.hoveredRich = rich
    this.pointed = this.blockIn(event.target)
    this.hoveredText = rich ? null : this.text.fieldAt(event.target)
    this.refresh()
  }

  /** Follows the pointer for the list ends. Over the chrome it holds still, so the line stays to be clicked. */
  private readonly onPointer = (event: MouseEvent): void => {
    const gone = event.type === "mouseout" && event.relatedTarget === null
    if (isChrome(event.target) || (event.type === "mouseout" && !gone)) return
    this.pointer = gone ? null : { x: event.clientX, y: event.clientY }
    this.schedule()
  }

  private readonly onFocus = (event: FocusEvent): void => {
    this.focusedText = event.type === "focusin" ? this.text.fieldAt(event.target) : null
    this.focusedRich = event.type === "focusin" && this.richEvent(event)
    this.refresh()
  }

  /** Follow a press on a block's handle until it is let go. The rest of the chrome holds still meanwhile, so the handle keeps the pointer. */
  private startDrag(field: string, path: BlockPath, at: Point): void {
    const source = findBlock(field, path, this.scope.all(BLOCK_SELECTOR))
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
export function startEditor(actions: BlockActions, scope: Scope): Editor {
  return new Editor(actions, scope)
}
