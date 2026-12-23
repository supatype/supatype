import React, { useCallback, useEffect, useMemo, useState } from "react"
import {
  $applyNodeReplacement,
  $getNodeByKey,
  COMMAND_PRIORITY_LOW,
  DecoratorNode,
  KEY_ENTER_COMMAND,
  SKIP_DOM_SELECTION_TAG,
  type EditorConfig,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
} from "lexical"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { useLexicalEditable } from "@lexical/react/useLexicalEditable"
import { isSupatypeBlockNode, SUPATYPE_BLOCK_NODE_TYPE, toBlockEntry, type BlockEntry, type SerializedSupatypeBlockNode } from "@supatype/types/lexical"
import { blockCardText, type BlockCardText } from "../block-preview.js"
import { useBlockConfig, usesPopover } from "../block-config.js"
import type { RenderBlock } from "../block-types.js"
import { useEditorParts } from "../parts.js"
import { joinClasses, themeClass, useClickToSelect, useShieldFromEditor } from "./block-view.js"

/** What a card says for a node that is not a readable block. */
const UNREADABLE_CARD: BlockCardText = {
  label: "Unreadable",
  glyph: "!",
  icon: undefined,
  title: "",
  subtitle: "This block could not be read and is kept exactly as it was saved.",
}

/**
 * The entry a saved node holds, for showing it. A well formed one is kept as it is, unknown data keys
 * included. Saved JSON is untrusted: a malformed one is read with what it has, only to be drawn.
 */
function readBlock(json: SerializedSupatypeBlockNode): BlockEntry {
  if (isSupatypeBlockNode(json)) return json.block
  return toBlockEntry(Reflect.get(json, "block")) ?? { type: "", data: {} }
}

/** The classes a card is drawn with. */
interface BlockCardClasses {
  className: string | undefined
  selectedClassName: string | undefined
  titleClassName: string | undefined
}

/**
 * Writes a block's next entry into its node. The edit leaves the page's selection alone: a form
 * outside the document would otherwise lose its focus to the remembered caret (see {@link BlockFieldsPopover}).
 */
export function writeBlock(editor: LexicalEditor, nodeKey: NodeKey, next: BlockEntry): void {
  editor.update(() => { $blockNodeByKey(nodeKey)?.setBlock(next) }, { tag: SKIP_DOM_SELECTION_TAG })
}

/** {@link writeBlock} for one node, as the `onChange` a form or a body is given. */
function useBlockWriter(nodeKey: NodeKey): (next: BlockEntry) => void {
  const [editor] = useLexicalComposerContext()
  return useCallback((next: BlockEntry) => { writeBlock(editor, nodeKey, next) }, [editor, nodeKey])
}

/**
 * The popover with the host's fields form for the block, writing each change back to the node.
 *
 * The form sits outside the document. After each change Lexical would put its remembered caret
 * back on the page, and the next key would land in the document. The change tells it not to.
 */
function BlockFieldsPopover({ nodeKey, block, anchor }: { nodeKey: NodeKey; block: BlockEntry; anchor: HTMLElement }): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const { Popover } = useEditorParts()
  const { renderBlockFields, blockTypes, locale, setOpenKey } = useBlockConfig()
  const onChange = useBlockWriter(nodeKey)
  const onClose = useCallback(() => { setOpenKey(null); editor.focus() }, [editor, setOpenKey])
  if (renderBlockFields === undefined) return null
  const label = `${blockCardText(block, blockTypes, locale).label} fields`
  return <Popover label={label} anchor={anchor} onClose={onClose}>{renderBlockFields(block, onChange)}</Popover>
}

/** Runs `onEnter` when Enter is pressed while the block node is the selected node. */
function useOnEnter(nodeKey: NodeKey, selected: boolean, onEnter: (() => void) | undefined): void {
  const [editor] = useLexicalComposerContext()
  useEffect(() => {
    if (!selected || onEnter === undefined) return undefined
    return editor.registerCommand(KEY_ENTER_COMMAND, (event) => {
      event?.preventDefault()
      onEnter()
      return true
    }, COMMAND_PRIORITY_LOW)
  }, [editor, nodeKey, onEnter, selected])
}

/** What tells the host this block was chosen, or undefined when the host does not take selection or the block is unreadable. */
function useTellHost(nodeKey: NodeKey, block: BlockEntry, unreadable: boolean): (() => void) | undefined {
  const onChange = useBlockWriter(nodeKey)
  const { onSelectBlock } = useBlockConfig()
  return useMemo(() => (onSelectBlock === undefined || unreadable ? undefined : () => { onSelectBlock({ key: nodeKey, block, onChange }) }), [onSelectBlock, unreadable, nodeKey, block, onChange])
}

/** The card's icon, label, title and subtitle. */
function CardText({ text, titleClassName }: { text: ReturnType<typeof blockCardText>; titleClassName?: string }): React.ReactElement {
  const { BlockIcon } = useEditorParts()
  return (
    <>
      <span aria-hidden="true">{text.icon === undefined ? text.glyph : <BlockIcon name={text.icon} />}</span> <strong>{text.label}</strong>
      {text.title !== "" && <div {...(titleClassName !== undefined && { className: titleClassName })}>{text.title}</div>}
      {text.subtitle !== "" && <div>{text.subtitle}</div>}
    </>
  )
}

/**
 * The block as the editor shows it: a card with its kind's label and icon and the title and subtitle
 * its preview names. With a fields form and while editing, pressing it (or Enter on it) opens the
 * form in a popover anchored to the card. A kind the editor was not told about is still a labelled card.
 * When the host takes selection (`onSelectBlock`), Enter tells it again instead of opening the popover.
 */
function BlockCard({ nodeKey, block, unreadable, classes: { className, selectedClassName, titleClassName } }: {
  nodeKey: NodeKey
  block: BlockEntry
  /** True when the node saved something that is not a readable block: it is drawn as such and kept untouched. */
  unreadable: boolean
  classes: BlockCardClasses
}): React.ReactElement {
  const selected = useClickToSelect(nodeKey)
  const editable = useLexicalEditable()
  const config = useBlockConfig()
  const [card, setCard] = useState<HTMLDivElement | null>(null)
  const text = unreadable ? UNREADABLE_CARD : blockCardText(block, config.blockTypes, config.locale)
  const canOpen = editable && usesPopover(config) && !unreadable
  const tellHost = useTellHost(nodeKey, block, unreadable)
  useOnEnter(nodeKey, selected, canOpen ? () => { config.setOpenKey(nodeKey) } : tellHost)
  const classes = joinClasses(className, selected ? selectedClassName : undefined)
  return (
    <div
      ref={setCard}
      role={canOpen ? "button" : "group"}
      aria-label={`${text.label} block`}
      {...(canOpen && { tabIndex: 0, onClick: () => { config.setOpenKey(nodeKey) } })}
      {...(classes !== "" && { className: classes })}
    >
      <CardText text={text} {...(titleClassName !== undefined && { titleClassName })} />
      {canOpen && config.openKey === nodeKey && card !== null && <BlockFieldsPopover nodeKey={nodeKey} block={block} anchor={card} />}
    </div>
  )
}

/**
 * A block drawn by the host's own body: the frame carries the theme's block classes and is selected
 * by a press that is not on a field. Keys and text typed into the body's fields stay with them.
 */
function BlockFrame({ nodeKey, block, render, classes: { className, selectedClassName } }: {
  nodeKey: NodeKey
  block: BlockEntry
  render: RenderBlock
  classes: BlockCardClasses
}): React.ReactElement {
  const selected = useClickToSelect(nodeKey)
  const editable = useLexicalEditable()
  const { blockTypes, locale, onSelectBlock } = useBlockConfig()
  const [body, setBody] = useState<HTMLDivElement | null>(null)
  const onChange = useBlockWriter(nodeKey)
  useShieldFromEditor(body)
  const tellHost = useMemo(() => (onSelectBlock === undefined ? undefined : () => { onSelectBlock({ key: nodeKey, block, onChange }) }), [onSelectBlock, nodeKey, block, onChange])
  useOnEnter(nodeKey, selected, tellHost)
  const classes = joinClasses(className, selected ? selectedClassName : undefined)
  return (
    <div role="group" aria-label={`${blockCardText(block, blockTypes, locale).label} block`} {...(classes !== "" && { className: classes })}>
      <div ref={setBody}>{render({ block, selected, editable, onChange })}</div>
    </div>
  )
}

/** What a node draws: the host's body when it gave one and the node is a readable block, else the summary card. */
function BlockView({ nodeKey, block, unreadable, classes }: {
  nodeKey: NodeKey
  block: BlockEntry
  unreadable: boolean
  classes: BlockCardClasses
}): React.ReactElement {
  const { renderBlock } = useBlockConfig()
  if (renderBlock !== undefined && !unreadable) return <BlockFrame nodeKey={nodeKey} block={block} render={renderBlock} classes={classes} />
  return <BlockCard nodeKey={nodeKey} block={block} unreadable={unreadable} classes={classes} />
}

/**
 * A block of a Supatype `Blocks` kind inside a rich text document, as a block of its own. It saves
 * exactly the entry a `Blocks` column holds: `{ type: "supatype-block", version: 1, block: { type, data } }`.
 */
export class SupatypeBlockNode extends DecoratorNode<React.ReactElement> {
  __block: BlockEntry
  /** The saved node as it was found, when it is not a readable block; saved back unchanged. */
  __unreadable: SerializedSupatypeBlockNode | null

  static getType(): string {
    return SUPATYPE_BLOCK_NODE_TYPE
  }

  static clone(node: SupatypeBlockNode): SupatypeBlockNode {
    return new SupatypeBlockNode(node.__block, node.__unreadable, node.__key)
  }

  /** A node that is not a readable block keeps its saved JSON, so saving the document does not rewrite it. */
  static importJSON(json: SerializedSupatypeBlockNode): SupatypeBlockNode {
    return $createSupatypeBlockNode(readBlock(json), isSupatypeBlockNode(json) ? null : json)
  }

  constructor(block: BlockEntry, unreadable: SerializedSupatypeBlockNode | null = null, key?: NodeKey) {
    super(key)
    this.__block = block
    this.__unreadable = unreadable
  }

  /** The entry the node holds. */
  getBlock(): BlockEntry {
    return this.getLatest().__block
  }

  /** True when the node saved something that is not a readable block: it is kept as it was and never rewritten. */
  isUnreadable(): boolean {
    return this.getLatest().__unreadable !== null
  }

  /** Replaces the whole entry. The entry given is kept as it is, so keys the editor does not know survive. */
  setBlock(block: BlockEntry): void {
    const writable = this.getWritable()
    writable.__block = block
    writable.__unreadable = null
  }

  exportJSON(): SerializedSupatypeBlockNode {
    return this.getLatest().__unreadable ?? { type: SUPATYPE_BLOCK_NODE_TYPE, version: 1, block: this.getBlock() }
  }

  createDOM(): HTMLElement {
    return document.createElement("div")
  }

  updateDOM(): false {
    return false
  }

  isInline(): false {
    return false
  }

  decorate(_editor: unknown, config: EditorConfig): React.ReactElement {
    return (
      <BlockView
        nodeKey={this.getKey()}
        block={this.getBlock()}
        unreadable={this.getLatest().__unreadable !== null}
        classes={{
          className: themeClass(config, "block"),
          selectedClassName: themeClass(config, "blockSelected"),
          titleClassName: themeClass(config, "blockTitle"),
        }}
      />
    )
  }
}

/** A new block node holding `block`; `unreadable` is the saved JSON of a node that was no block, kept as it was. */
export function $createSupatypeBlockNode(block: BlockEntry, unreadable: SerializedSupatypeBlockNode | null = null): SupatypeBlockNode {
  return $applyNodeReplacement(new SupatypeBlockNode(block, unreadable))
}

export function $isSupatypeBlockNode(node: LexicalNode | null | undefined): node is SupatypeBlockNode {
  return node instanceof SupatypeBlockNode
}

/** The block node with `key`, or null when there is none. */
export function $blockNodeByKey(key: NodeKey): SupatypeBlockNode | null {
  const node = $getNodeByKey(key)
  return $isSupatypeBlockNode(node) ? node : null
}
