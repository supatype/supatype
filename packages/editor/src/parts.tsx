import React from "react"
import { createPortal } from "react-dom"
import { usePortalRoot } from "./portal-root.js"
import { glyphOfIcon } from "./block-preview.js"
import { useFloatingPlace, type AnchorEdges } from "./floating.js"

/**
 * The pieces the editor draws its chrome with: the frame, the toolbar and its buttons, menus and
 * dialogs. The editor never imports a design system. Studio passes its own primitives, AutoForm
 * passes the app's auto parts, and an app that passes nothing gets plain elements styled by
 * `@supatype/editor/styles.css` (the `su-richtext` and `su-rt-*` classes).
 *
 * A part only has to honour the props named here. Anything else it draws is its own.
 */

/** The box round the toolbar and the text. */
export interface FrameProps {
  className?: string | undefined
  editable: boolean
  children: React.ReactNode
}

/** The row of formatting buttons. It must render `role="toolbar"` and the `aria-label` it is given. */
export interface ToolbarProps {
  "aria-label": string
  children: React.ReactNode
}

/**
 * One button in the toolbar or in a block's menu. `label` is its accessible name. The editor
 * prevents the default on mouse down so the text keeps its selection, and acts on click, which
 * Enter and Space also send.
 */
export interface ToolButtonProps {
  label: string
  onMouseDown: (event: React.MouseEvent<HTMLButtonElement>) => void
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
  disabled?: boolean | undefined
  children: React.ReactNode
}

/** A plain button in a dialog: insert, upload, cancel. */
export interface ActionButtonProps {
  onClick: () => void
  disabled?: boolean | undefined
  variant: "primary" | "secondary"
  children: React.ReactNode
}

/** A one-line text box in a dialog. */
export interface TextInputProps {
  id: string
  value: string
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void
  placeholder?: string | undefined
  "aria-label": string
  autoFocus?: boolean | undefined
}

/** A dialog over the page: picking an image, giving an embed's address. */
export interface DialogProps {
  label: string
  onClose: () => void
  children: React.ReactNode
}

/** A floating list of choices: the slash menu and a block's menu. It must render `role="listbox"` or `role="menu"` as given. */
export interface MenuProps {
  role: "listbox" | "menu"
  "aria-label": string
  children: React.ReactNode
}

/** One choice in a menu. */
export interface MenuItemProps {
  id?: string | undefined
  role: "option" | "menuitem"
  selected: boolean
  onClick: () => void
  onMouseEnter?: (() => void) | undefined
  children: React.ReactNode
}

/**
 * A panel anchored to an element, holding a block's fields. It must sit beside `anchor`, call
 * `onClose` on Escape and on a press outside both it and `anchor`, and render `role="dialog"` with
 * the `aria-label` it is given. It is not modal.
 */
export interface PopoverProps {
  label: string
  anchor: HTMLElement
  onClose: () => void
  children: React.ReactNode
}

/**
 * The grip on a block's toolbar that the block is dragged by. It must render a draggable element
 * (`draggable`), pass `onDragStart` and `onDragEnd` to it, and show a grab cursor itself: a cursor
 * set by the host's button styles would hide that the grip drags. It must not
 * stop the default of a mouse down: browsers start no drag from a press that was prevented.
 */
export interface DragHandleProps {
  label: string
  onDragStart: (event: React.DragEvent<HTMLElement>) => void
  onDragEnd: (event: React.DragEvent<HTMLElement>) => void
  children: React.ReactNode
}

/** The small bar over the block that holds the caret. The editor places it on the window; the part draws the bar and must render `role="toolbar"`. */
export interface FloatingToolbarProps {
  "aria-label": string
  children: React.ReactNode
}

/** A block kind's icon, by the name the schema gives it. */
export interface BlockIconProps {
  name: string
}

export interface EditorParts {
  Frame: React.ComponentType<FrameProps>
  Toolbar: React.ComponentType<ToolbarProps>
  ToolbarDivider: React.ComponentType
  ToolButton: React.ComponentType<ToolButtonProps>
  /** The box the editable text and its placeholder sit in. It must be `position: relative`. */
  Surface: React.ComponentType<{ children: React.ReactNode }>
  Placeholder: React.ComponentType<{ children: React.ReactNode }>
  /** A line of explanation above the text, such as why a document is read only. It must render `role="status"`. */
  Notice: React.ComponentType<{ children: React.ReactNode }>
  ActionButton: React.ComponentType<ActionButtonProps>
  TextInput: React.ComponentType<TextInputProps>
  Dialog: React.ComponentType<DialogProps>
  Menu: React.ComponentType<MenuProps>
  MenuItem: React.ComponentType<MenuItemProps>
  /** The grip a block is dragged by, on the block toolbar. The default always shows a grab cursor. */
  DragHandle: React.ComponentType<DragHandleProps>
  /** The small bar that floats above the block holding the caret: its kind, grip, move and more. */
  FloatingToolbar: React.ComponentType<FloatingToolbarProps>
  /** The panel a block's fields open in, anchored to its card. */
  Popover: React.ComponentType<PopoverProps>
  /** The "+ Add block" row under the last block. It takes a tool button's props; a host draws it as its own quiet appender. */
  AppendButton: React.ComponentType<ToolButtonProps>
  /** A block kind's icon on its card and slash entry. Draw a name you do not know with `DefaultBlockIcon`. */
  BlockIcon: React.ComponentType<BlockIconProps>
}

/** Joins the class names that are set. */
export function classNames(...names: (string | false | null | undefined)[]): string {
  return names.filter((name): name is string => typeof name === "string" && name !== "").join(" ")
}

function Frame({ className, editable, children }: FrameProps): React.ReactElement {
  return <div className={classNames("su-richtext", className, !editable && "su-richtext-readonly")}>{children}</div>
}

function Toolbar({ children, ...props }: ToolbarProps): React.ReactElement {
  return <div className="su-richtext-toolbar" role="toolbar" {...props}>{children}</div>
}

function ToolbarDivider(): React.ReactElement {
  return <span className="su-richtext-toolbar-divider" aria-hidden />
}

function ToolButton({ label, children, ...props }: ToolButtonProps): React.ReactElement {
  return <button type="button" title={label} aria-label={label} {...props}>{children}</button>
}

/** The grip. The cursor is inline so no stylesheet of the host can turn it into a pointer. */
function DragHandle({ label, children, ...props }: DragHandleProps): React.ReactElement {
  return (
    <button type="button" draggable title={label} aria-label={label} className="su-richtext-drag-handle" style={{ cursor: "grab" }} {...props}>
      {children}
    </button>
  )
}

const FLOATING_BAR_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 2,
  padding: 2,
  borderRadius: 6,
  border: "1px solid var(--su-rt-border, #e5e7eb)",
  background: "var(--su-rt-bg, #ffffff)",
  boxShadow: "0 2px 8px rgba(0, 0, 0, 0.12)",
}

function FloatingToolbar({ children, ...props }: FloatingToolbarProps): React.ReactElement {
  return <div className="su-richtext-block-toolbar" role="toolbar" style={FLOATING_BAR_STYLE} {...props}>{children}</div>
}

function Surface({ children }: { children: React.ReactNode }): React.ReactElement {
  return <div className="su-richtext-surface">{children}</div>
}

function Placeholder({ children }: { children: React.ReactNode }): React.ReactElement {
  return <div className="su-richtext-placeholder">{children}</div>
}

function Notice({ children }: { children: React.ReactNode }): React.ReactElement {
  return <div className="su-richtext-notice" role="status">{children}</div>
}

function ActionButton({ variant, children, ...props }: ActionButtonProps): React.ReactElement {
  return <button type="button" className={`su-richtext-action su-richtext-action-${variant}`} {...props}>{children}</button>
}

function TextInput({ onChange, ...props }: TextInputProps): React.ReactElement {
  return <input type="text" className="su-richtext-input" onChange={onChange} {...props} />
}

function Dialog({ label, onClose, children }: DialogProps): React.ReactElement {
  return (
    <div className="su-richtext-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="su-richtext-dialog" role="dialog" aria-modal="true" aria-label={label} onKeyDown={(e) => { if (e.key === "Escape") onClose() }}>
        {children}
      </div>
    </div>
  )
}

function Menu({ children, ...props }: MenuProps): React.ReactElement {
  return <div className="su-richtext-menu" {...props}>{children}</div>
}

function MenuItem({ selected, children, ...props }: MenuItemProps): React.ReactElement {
  return (
    <button type="button" tabIndex={-1} className={classNames("su-richtext-menu-item", selected && "su-richtext-menu-item-selected")} aria-selected={props.role === "option" ? selected : undefined} {...props}>
      {children}
    </button>
  )
}

/** The space kept between the popover and its anchor, in pixels. */
const POPOVER_GAP = 8

/**
 * Calls `close` on a press outside `ref`, and outside `anchor` too when one is given: the dismissal a
 * `Popover` or a menu owes the editor besides Escape. For a host drawing its own.
 */
export function useOutsidePress(ref: React.RefObject<HTMLElement | null>, close: () => void, anchor?: HTMLElement): void {
  React.useEffect(() => {
    const onDown = (event: MouseEvent): void => {
      // The path, not the target: a press inside a shadow root is retargeted to its host at the document.
      const path = event.composedPath()
      const inside = (element: Element | null | undefined): boolean => element !== null && element !== undefined && path.includes(element)
      if (!inside(ref.current) && !inside(anchor)) close()
    }
    document.addEventListener("mousedown", onDown)
    return () => { document.removeEventListener("mousedown", onDown) }
  }, [ref, close, anchor])
}

/** What a popover's box is given: its role and name, and where it sits on the window. */
export interface PopoverShellProps {
  role: "dialog"
  "aria-label": string
  style: React.CSSProperties
  children: React.ReactNode
}

function DefaultPopoverShell({ children, ...props }: PopoverShellProps): React.ReactElement {
  return <div className="su-richtext-popover" {...props}>{children}</div>
}

/** Holds the box in `ref` under `anchor`, or over it when the window has no room below. */
function usePopoverPlace(ref: React.RefObject<HTMLElement | null>, anchor: HTMLElement): React.CSSProperties {
  const edges = React.useCallback((): AnchorEdges => {
    const box = anchor.getBoundingClientRect()
    return { below: box.bottom + POPOVER_GAP, above: box.top - POPOVER_GAP, left: box.left }
  }, [anchor])
  const find = React.useCallback(() => ref.current?.firstElementChild, [ref])
  return useFloatingPlace(find, edges)
}

/**
 * A `Popover` part's behaviour: fixed beside `anchor` on the window, closed on Escape and on a press
 * outside it and `anchor`. `Shell` draws the box, so a host supplies only its look.
 */
export function AnchoredPopover({ label, anchor, onClose, children, Shell = DefaultPopoverShell }: PopoverProps & {
  Shell?: React.ComponentType<PopoverShellProps>
}): React.ReactElement {
  const ref = React.useRef<HTMLDivElement>(null)
  useOutsidePress(ref, onClose, anchor)
  const portalRoot = usePortalRoot()
  const style = usePopoverPlace(ref, anchor)
  return createPortal(
    <div ref={ref} onKeyDown={(e) => { if (e.key === "Escape") onClose() }}>
      <Shell role="dialog" aria-label={label} style={style}>{children}</Shell>
    </div>,
    portalRoot,
  )
}

function Popover(props: PopoverProps): React.ReactElement {
  return <AnchoredPopover {...props} />
}

/** The default icon: a glyph or emoji of at most two characters, else the default mark. */
export function DefaultBlockIcon({ name }: BlockIconProps): React.ReactElement {
  return <>{glyphOfIcon(name)}</>
}

/** The parts an editor uses when its caller passes none: plain elements and the package stylesheet. */
export const defaultEditorParts: EditorParts = {
  Frame,
  Toolbar,
  ToolbarDivider,
  ToolButton,
  Surface,
  Placeholder,
  Notice,
  ActionButton,
  TextInput,
  Dialog,
  Menu,
  MenuItem,
  DragHandle,
  FloatingToolbar,
  Popover,
  AppendButton: ToolButton,
  BlockIcon: DefaultBlockIcon,
}

const PartsContext = React.createContext<EditorParts>(defaultEditorParts)

/** Supplies the parts to every plugin of one editor. */
export function EditorPartsProvider({ parts, children }: { parts: EditorParts; children: React.ReactNode }): React.ReactElement {
  return <PartsContext.Provider value={parts}>{children}</PartsContext.Provider>
}

/** The parts the editor above this point draws with. */
export function useEditorParts(): EditorParts {
  return React.useContext(PartsContext)
}
