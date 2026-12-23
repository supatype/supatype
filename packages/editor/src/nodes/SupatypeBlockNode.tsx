import React, { useCallback, useEffect, useState } from "react"
import {
  $applyNodeReplacement,
  $getNodeByKey,
  COMMAND_PRIORITY_LOW,
  DecoratorNode,
  KEY_ENTER_COMMAND,
  type EditorConfig,
  type LexicalNode,
  type NodeKey,
} from "lexical"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { useLexicalEditable } from "@lexical/react/useLexicalEditable"
import { isSupatypeBlockNode, SUPATYPE_BLOCK_NODE_TYPE, type BlockEntry, type SerializedSupatypeBlockNode } from "@supatype/types/lexical"
import { blockCardText } from "../block-preview.js"
import { useBlockConfig } from "../block-config.js"
import { useEditorParts } from "../parts.js"
import { joinClasses, themeClass, useClickToSelect } from "./block-view.js"

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/**
 * The entry a saved node holds. A well formed one is kept as it is, unknown data keys included. Saved
 * JSON is untrusted, so a malformed one is read as an entry with what it has rather than dropped.
 */
function readBlock(json: SerializedSupatypeBlockNode): BlockEntry {
  if (isSupatypeBlockNode(json)) return json.block
  const raw: unknown = Reflect.get(json, "block")
  const fields = isRecord(raw) ? raw : {}
  const type = fields["type"]
  const data = fields["data"]
  return { type: typeof type === "string" ? type : "", data: isRecord(data) ? data : {} }
}

/** The classes a card is drawn with. */
interface BlockCardClasses {
  className: string | undefined
  selectedClassName: string | undefined
  titleClassName: string | undefined
}

/** The popover with the host's fields form for the block, writing each change back to the node. */
function BlockFieldsPopover({ nodeKey, block, anchor }: { nodeKey: NodeKey; block: BlockEntry; anchor: HTMLElement }): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const { Popover } = useEditorParts()
  const { renderBlockFields, blockTypes, locale, setOpenKey } = useBlockConfig()
  const onChange = useCallback((next: BlockEntry) => {
    editor.update(() => { $blockNodeByKey(nodeKey)?.setBlock(next) })
  }, [editor, nodeKey])
  const onClose = useCallback(() => { setOpenKey(null); editor.focus() }, [editor, setOpenKey])
  if (renderBlockFields === undefined) return null
  const label = `${blockCardText(block, blockTypes, locale).label} fields`
  return <Popover label={label} anchor={anchor} onClose={onClose}>{renderBlockFields(block, onChange)}</Popover>
}

/** Opens the popover when Enter is pressed while the card is the selected node. */
function useOpenOnEnter(nodeKey: NodeKey, selected: boolean, canOpen: boolean): void {
  const [editor] = useLexicalComposerContext()
  const { setOpenKey } = useBlockConfig()
  useEffect(() => {
    if (!selected || !canOpen) return undefined
    return editor.registerCommand(KEY_ENTER_COMMAND, (event) => {
      event?.preventDefault()
      setOpenKey(nodeKey)
      return true
    }, COMMAND_PRIORITY_LOW)
  }, [canOpen, editor, nodeKey, selected, setOpenKey])
}

/**
 * The block as the editor shows it: a card with its kind's label and icon and the title and subtitle
 * its preview names. With a fields form and while editing, pressing it (or Enter on it) opens the
 * form in a popover anchored to the card. A kind the editor was not told about is still a labelled card.
 */
function BlockCard({ nodeKey, block, classes: { className, selectedClassName, titleClassName } }: {
  nodeKey: NodeKey
  block: BlockEntry
  classes: BlockCardClasses
}): React.ReactElement {
  const selected = useClickToSelect(nodeKey)
  const editable = useLexicalEditable()
  const { blockTypes, renderBlockFields, locale, openKey, setOpenKey } = useBlockConfig()
  const { BlockIcon } = useEditorParts()
  const [card, setCard] = useState<HTMLDivElement | null>(null)
  const text = blockCardText(block, blockTypes, locale)
  const canOpen = editable && renderBlockFields !== undefined
  useOpenOnEnter(nodeKey, selected, canOpen)
  const classes = joinClasses(className, selected ? selectedClassName : undefined)
  return (
    <div
      ref={setCard}
      role={canOpen ? "button" : "group"}
      aria-label={`${text.label} block`}
      {...(canOpen && { tabIndex: 0, onClick: () => { setOpenKey(nodeKey) } })}
      {...(classes !== "" && { className: classes })}
    >
      <span aria-hidden="true">{text.icon === undefined ? text.glyph : <BlockIcon name={text.icon} />}</span> <strong>{text.label}</strong>
      {text.title !== "" && <div {...(titleClassName !== undefined && { className: titleClassName })}>{text.title}</div>}
      {text.subtitle !== "" && <div>{text.subtitle}</div>}
      {canOpen && openKey === nodeKey && card !== null && <BlockFieldsPopover nodeKey={nodeKey} block={block} anchor={card} />}
    </div>
  )
}

/**
 * A block of a Supatype `Blocks` kind inside a rich text document, as a block of its own. It saves
 * exactly the entry a `Blocks` column holds: `{ type: "supatype-block", version: 1, block: { type, data } }`.
 */
export class SupatypeBlockNode extends DecoratorNode<React.ReactElement> {
  __block: BlockEntry

  static getType(): string {
    return SUPATYPE_BLOCK_NODE_TYPE
  }

  static clone(node: SupatypeBlockNode): SupatypeBlockNode {
    return new SupatypeBlockNode(node.__block, node.__key)
  }

  static importJSON(json: SerializedSupatypeBlockNode): SupatypeBlockNode {
    return $createSupatypeBlockNode(readBlock(json))
  }

  constructor(block: BlockEntry, key?: NodeKey) {
    super(key)
    this.__block = block
  }

  /** The entry the node holds. */
  getBlock(): BlockEntry {
    return this.getLatest().__block
  }

  /** Replaces the whole entry. The entry given is kept as it is, so keys the editor does not know survive. */
  setBlock(block: BlockEntry): void {
    this.getWritable().__block = block
  }

  exportJSON(): SerializedSupatypeBlockNode {
    return { type: SUPATYPE_BLOCK_NODE_TYPE, version: 1, block: this.getBlock() }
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
      <BlockCard
        nodeKey={this.getKey()}
        block={this.getBlock()}
        classes={{
          className: themeClass(config, "block"),
          selectedClassName: themeClass(config, "blockSelected"),
          titleClassName: themeClass(config, "blockTitle"),
        }}
      />
    )
  }
}

/** A new block node holding `block`. */
export function $createSupatypeBlockNode(block: BlockEntry): SupatypeBlockNode {
  return $applyNodeReplacement(new SupatypeBlockNode(block))
}

export function $isSupatypeBlockNode(node: LexicalNode | null | undefined): node is SupatypeBlockNode {
  return node instanceof SupatypeBlockNode
}

/** The block node with `key`, or null when there is none. */
export function $blockNodeByKey(key: NodeKey): SupatypeBlockNode | null {
  const node = $getNodeByKey(key)
  return $isSupatypeBlockNode(node) ? node : null
}
