import { useEffect } from "react"
import { CLICK_COMMAND, COMMAND_PRIORITY_LOW, type EditorConfig, type NodeKey } from "lexical"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { useLexicalNodeSelection } from "@lexical/react/useLexicalNodeSelection"

/** A class the theme names under `key`, or nothing. */
export function themeClass(config: EditorConfig, key: string): string | undefined {
  const value: unknown = config.theme[key]
  return typeof value === "string" && value !== "" ? value : undefined
}

/** The classes given, without the empty ones, as one class attribute. */
export function joinClasses(...classes: (string | undefined)[]): string {
  return classes.filter((c) => c !== undefined && c !== "").join(" ")
}

/** What a press inside a block's body must reach: a field the user is using, not the block's frame. */
const CONTROL_SELECTOR = "input, textarea, select, button, [contenteditable]:not([contenteditable='false'])"

/** True when `target` is a control inside `boundary`, or inside one, the boundary itself not counted. */
export function isInsideControl(target: EventTarget | null, boundary: Element): boolean {
  if (!(target instanceof Element)) return false
  const control = target.closest(CONTROL_SELECTOR)
  return control !== null && control !== boundary && boundary.contains(control)
}

/**
 * Whether the block node `nodeKey` is selected. Clicking it selects it on its own, or adds it to the
 * selection with Shift held, so it can be deleted or changed like text. A click that lands on a
 * field inside the block's body is that field's, and does not select the node.
 */
export function useClickToSelect(nodeKey: NodeKey): boolean {
  const [editor] = useLexicalComposerContext()
  const [selected, setSelected, clearSelection] = useLexicalNodeSelection(nodeKey)
  useEffect(() => editor.registerCommand(CLICK_COMMAND, (event) => {
    const element = editor.getElementByKey(nodeKey)
    if (element === null || !(event.target instanceof Node) || !element.contains(event.target)) return false
    if (isInsideControl(event.target, element)) return false
    if (!event.shiftKey) clearSelection()
    setSelected(true)
    return true
  }, COMMAND_PRIORITY_LOW), [clearSelection, editor, nodeKey, setSelected])
  return selected
}

/**
 * The events Lexical turns into editor commands: keys, text input, clipboard, composition and drags.
 * One of these from a field in a block's body is for the field.
 */
const EDITOR_EVENTS = [
  "keydown", "keyup", "keypress", "beforeinput", "input", "textInput", "paste", "cut", "copy",
  "compositionstart", "compositionupdate", "compositionend", "dragstart", "dragover", "drop",
] as const

/**
 * Keeps the editor from acting on events from inside `body`. Lexical listens on the whole editable
 * surface, so a Backspace in a field inside a block's body would reach its delete command and remove
 * the block. Lexical skips an event it has marked handled; the mark is set here, and the event still
 * travels on to the field and to React.
 */
export function useShieldFromEditor(body: HTMLElement | null): void {
  useEffect(() => {
    if (body === null) return undefined
    const shield = (event: Event): void => { Reflect.set(event, "_lexicalHandled", true) }
    for (const name of EDITOR_EVENTS) body.addEventListener(name, shield)
    return () => { for (const name of EDITOR_EVENTS) body.removeEventListener(name, shield) }
  }, [body])
}
