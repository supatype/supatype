import type { BlockPath } from "@supatype/client/bindings"
import { fieldLocation } from "./field-location.js"
import { ATTR } from "./markers.js"
import { Scope } from "./scope.js"

/** Where an edited text goes: the field, and for text inside a block its path and name. */
export type TextInput = (field: string, text: string, target: { path?: BlockPath; sub?: string }) => void

const FIELD = `[${ATTR.field}]`
const RICH = "[data-supatype-richtext],[data-supatype-editing]"
const PLAIN = "plaintext-only"

/** Whether this browser edits text with `contenteditable="plaintext-only"`. */
export function plaintextOnlySupported(): boolean {
  const probe = document.createElement("div")
  // A DOM that does not implement editing (jsdom) reads back any value, so it must also know `isContentEditable`.
  if (!("isContentEditable" in probe)) return false
  try {
    probe.contentEditable = PLAIN
  } catch {
    return false
  }
  return probe.contentEditable === PLAIN
}

/** An element that holds only text and is not part of a rich text field. */
function isPlainText(element: Element): boolean {
  return element.childElementCount === 0 && element.closest(RICH) === null
}

/** How far into `element`'s text the caret is, or null when the caret is not inside it. */
export function caretOffset(element: Element): number | null {
  const selection = getSelection()
  const range = selection !== null && selection.rangeCount > 0 && selection.isCollapsed ? selection.getRangeAt(0) : null
  if (range === null || !element.contains(range.startContainer)) return null
  const before = document.createRange()
  before.selectNodeContents(element)
  before.setEnd(range.startContainer, range.startOffset)
  return before.toString().length
}

/** Put the caret `offset` characters into `element`'s text, clamped to its end. */
function placeCaret(element: Element, offset: number): void {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let left = offset
  let last: Text | null = null
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    if (!(node instanceof Text)) continue
    last = node
    if (left <= node.length) break
    left -= node.length
  }
  const range = document.createRange()
  if (last === null) range.setStart(element, 0)
  else range.setStart(last, Math.min(left, last.length))
  range.collapse(true)
  const selection = getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

/** Set `element`'s text in place. A site that rendered it holds its text node, so the node is kept and only its data changes. */
function writeText(element: Element, text: string): void {
  const only = element.childNodes.length === 1 ? element.firstChild : null
  if (only instanceof Text) only.data = text
  else element.textContent = text
}

/**
 * Turns the page's plain text fields into places to type, while editing is on, and tells `input`
 * what was typed: at most once per animation frame, plus once when the field loses focus.
 */
export class TextEditing {
  /** Each element made editable, with the `contenteditable` it had before (null for none). */
  private readonly original = new Map<Element, string | null>()
  private readonly pending = new Set<Element>()
  private readonly carets = new WeakMap<Element, number>()
  /** Per field: the text the person last typed, and the texts sent that Studio has not echoed back yet. */
  private readonly echoes = new WeakMap<Element, { typed: string; sent: string[] }>()
  private readonly watcher = new MutationObserver((records) => this.onChanged(records))
  private frame = 0
  /** The field a keystroke is changing, from `beforeinput` until its `input`: its own change, not an echo. */
  private typing: Element | null = null
  /** Hides the browser's focus ring on the fields, which would be a second outline round the editor's own. */
  private readonly ring = document.createElement("style")
  private readonly listening = new AbortController()

  constructor(
    private readonly input: TextInput,
    private readonly plaintext: boolean = plaintextOnlySupported(),
    private readonly scope: Scope = new Scope(),
  ) {
    this.ring.textContent = `${FIELD}[contenteditable]{outline:0}`
    document.head.append(this.ring)
    this.listen()
    this.sync()
  }

  private listen(): void {
    const options = { capture: true, signal: this.listening.signal }
    document.addEventListener("beforeinput", this.onBeforeInput, options)
    document.addEventListener("input", this.onInput, options)
    document.addEventListener("focusout", this.onBlur, options)
    document.addEventListener("selectionchange", this.onSelection, options)
    if (this.plaintext) return
    document.addEventListener("keydown", this.onKey, options)
    document.addEventListener("paste", this.onPaste, options)
  }

  /** Whether `element` is one of the fields being typed in. */
  has(element: Element | null): boolean {
    return element !== null && this.original.has(element)
  }

  /** The editable field containing `node`, or null. */
  fieldAt(node: EventTarget | null): Element | null {
    const field = node instanceof Element ? node.closest(FIELD) : null
    return this.has(field) ? field : null
  }

  /** Make editable every plain text field not yet editable, and give back the ones that stopped qualifying. Call again when the page changes. */
  sync(): void {
    for (const element of [...this.original.keys()]) {
      if (!element.isConnected || !isPlainText(element) || !this.scope.holds(element)) this.release(element)
    }
    for (const element of this.scope.all(FIELD)) {
      if (!this.original.has(element) && isPlainText(element) && this.scope.canType(element)) this.claim(element)
    }
  }

  /** Show the live values in the fields not being typed in. */
  paint(): void {
    for (const element of this.original.keys()) this.paintField(element)
    this.watcher.takeRecords()
  }

  private paintField(element: Element): void {
    const value = this.scope.textFor(element)
    if (value === undefined) return
    if (value === null) return this.scope.unpainted(element)
    this.scope.paintedNow(element)
    const state = this.echoesOf(element)
    const stale = this.acknowledge(state, value) && value !== state.typed
    const typing = this.pending.has(element) || (element === document.activeElement && document.hasFocus())
    if (stale || typing || element.textContent?.trim() === value.trim()) return
    state.typed = value
    state.sent = []
    writeText(element, value)
  }

  /** Whether `text` is one this page sent, which with the sends before it is now done with. */
  private acknowledge(state: { sent: string[] }, text: string): boolean {
    const at = state.sent.lastIndexOf(text)
    if (at >= 0) state.sent.splice(0, at + 1)
    return at >= 0
  }

  /** Put the caret `offset` characters into `element`, or at its end, unless the person is working outside the page. */
  focus(element: Element, offset: number | null): void {
    if (!(element instanceof HTMLElement) || !this.has(element) || !document.hasFocus()) return
    element.focus()
    placeCaret(element, offset ?? element.textContent?.length ?? 0)
  }

  /** Stop: send what is waiting, and put every element back exactly as it was. */
  destroy(): void {
    this.flush()
    cancelAnimationFrame(this.frame)
    this.listening.abort()
    this.ring.remove()
    this.watcher.disconnect()
    for (const element of [...this.original.keys()]) this.release(element)
  }

  private claim(element: Element): void {
    this.original.set(element, element.getAttribute("contenteditable"))
    element.setAttribute("contenteditable", this.plaintext ? PLAIN : "true")
    this.scope.paintedNow(element)
    this.watcher.observe(element, { characterData: true, childList: true, subtree: true })
  }

  private release(element: Element): void {
    const before = this.original.get(element)
    this.original.delete(element)
    this.pending.delete(element)
    if (before === undefined || before === null) element.removeAttribute("contenteditable")
    else element.setAttribute("contenteditable", before)
    this.watcher.takeRecords()
    this.rewatch()
  }

  /** The observer has no way to drop one element, so it watches the ones that are left. */
  private rewatch(): void {
    this.watcher.disconnect()
    for (const element of this.original.keys()) this.watcher.observe(element, { characterData: true, childList: true, subtree: true })
  }

  private readonly onBeforeInput = (event: Event): void => {
    this.typing = this.fieldAt(event.target)
  }

  private readonly onInput = (event: Event): void => {
    this.typing = null
    const field = this.fieldAt(event.target)
    if (field === null) return
    this.remember(field)
    this.echoesOf(field).typed = field.textContent ?? ""
    this.pending.add(field)
    if (this.frame === 0) this.frame = requestAnimationFrame(() => this.flush())
  }

  private readonly onBlur = (event: FocusEvent): void => {
    const field = this.fieldAt(event.target)
    if (field !== null) this.flush()
  }

  private readonly onSelection = (): void => {
    const active = this.fieldAt(document.activeElement)
    if (active !== null) this.remember(active)
  }

  private remember(field: Element): void {
    const offset = caretOffset(field)
    if (offset !== null) this.carets.set(field, offset)
  }

  /**
   * The site re-rendering this text from Studio's echo writes it again, and a browser puts the caret
   * at the start when text is rewritten. A change the typing did not cause gets the caret put back.
   */
  private onChanged(records: MutationRecord[]): void {
    const field = this.fieldAt(document.activeElement)
    if (field === null || !records.some((record) => field.contains(record.target))) return
    // The browser can report a keystroke's change before its `input` event: the caret is already right.
    if (field === this.typing) return
    this.filterEcho(field)
    const wanted = this.carets.get(field)
    if (wanted !== undefined && caretOffset(field) !== wanted) placeCaret(field, wanted)
  }

  private echoesOf(field: Element): { typed: string; sent: string[] } {
    const known = this.echoes.get(field)
    if (known !== undefined) return known
    const fresh = { typed: field.textContent ?? "", sent: [] }
    this.echoes.set(field, fresh)
    return fresh
  }

  /**
   * An echo equal to what is typed, or to a text this page sent, is Studio catching up: it is not a
   * change. A stale one (an older send arriving after newer typing) would erase characters, so the
   * typed text goes back. Anything else is a change from outside, and becomes the typed text.
   */
  private filterEcho(field: Element): void {
    const state = this.echoesOf(field)
    const now = field.textContent ?? ""
    const sentBefore = this.acknowledge(state, now)
    if (now === state.typed) return
    if (sentBefore) {
      writeText(field, state.typed)
      this.watcher.takeRecords()
    } else {
      state.sent = []
      state.typed = now
    }
  }

  private flush(): void {
    cancelAnimationFrame(this.frame)
    this.frame = 0
    const fields = [...this.pending]
    this.pending.clear()
    for (const field of fields) this.post(field)
  }

  private post(field: Element): void {
    const where = fieldLocation(field)
    if (where === null) return
    this.echoesOf(field).sent.push(field.textContent ?? "")
    this.input(where.field, field.textContent ?? "", {
      ...(where.path !== undefined && { path: where.path }),
      ...(where.sub !== undefined && { sub: where.sub }),
    })
  }

  /** Without plaintext-only, a new line would add markup, so Enter does nothing. */
  private readonly onKey = (event: KeyboardEvent): void => {
    if (event.key === "Enter" && this.fieldAt(event.target) !== null) event.preventDefault()
  }

  /** Without plaintext-only, a paste would bring the copied markup, so only its text goes in. */
  private readonly onPaste = (event: ClipboardEvent): void => {
    if (this.fieldAt(event.target) === null) return
    event.preventDefault()
    const text = (event.clipboardData?.getData("text/plain") ?? "").replace(/\r?\n/g, " ")
    document.execCommand("insertText", false, text)
  }
}
