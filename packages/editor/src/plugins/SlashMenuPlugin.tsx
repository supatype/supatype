import React, { useCallback, useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  LexicalTypeaheadMenuPlugin,
  MenuOption,
  useBasicTypeaheadTriggerMatch,
  type MenuRenderFn,
} from "@lexical/react/LexicalTypeaheadMenuPlugin"
import type { LexicalEditor, TextNode } from "lexical"
import { BLOCKS_GROUP, matchesQuery, type EditorCommand } from "../commands.js"
import { useEditorParts } from "../parts.js"
import { isShadowRoot, usePortalRoot, type PortalRoot } from "../portal-root.js"
import { requestInsert, useInsertRequest } from "./insert-request.js"
import { $selectedRootBlock } from "../block-actions.js"

/** One entry of the slash menu. */
class SlashOption extends MenuOption {
  readonly command: EditorCommand

  constructor(command: EditorCommand) {
    super(command.key)
    this.command = command
  }
}

/** The id of an entry, so the editing area can name the highlighted one to a screen reader. */
const optionId = (key: string): string => `su-richtext-slash-${key}`

/** Whether the entry at `index` is the first of a group, so the menu draws the group's heading above it. */
function startsGroup(options: readonly SlashOption[], index: number): boolean {
  const group = options[index]?.command.group
  return group !== undefined && options[index - 1]?.command.group !== group
}

function SlashMenu({ options, selectedIndex, select, highlight }: {
  options: readonly SlashOption[]
  selectedIndex: number | null
  select: (option: SlashOption) => void
  highlight: (index: number) => void
}): React.ReactElement {
  const { Menu, MenuItem, BlockIcon } = useEditorParts()
  return (
    <div className="su-richtext-slash">
      <Menu role="listbox" aria-label="Insert a block">
        {options.map((option, index) => (
          <React.Fragment key={option.key}>
            {startsGroup(options, index) && <div role="presentation" className="su-richtext-menu-group">{option.command.group}</div>}
            <MenuItem
              id={optionId(option.key)}
              role="option"
              selected={selectedIndex === index}
              onClick={() => { select(option) }}
              onMouseEnter={() => { highlight(index) }}
            >
              <span aria-hidden="true" className="su-richtext-menu-glyph">{option.command.icon === undefined ? option.command.glyph : <BlockIcon name={option.command.icon} />}</span>
              <span>{option.command.label}</span>
            </MenuItem>
          </React.Fragment>
        ))}
      </Menu>
    </div>
  )
}

/** Draws the menu at the typeahead's anchor, or nothing when no entry matches. */
const slashMenuRenderer = (options: readonly SlashOption[]): MenuRenderFn<SlashOption> =>
  (anchor, { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex }) => {
    if (anchor.current === null || options.length === 0) return null
    return createPortal(
      <SlashMenu options={options} selectedIndex={selectedIndex} select={selectOptionAndCleanUp} highlight={setHighlightedIndex} />,
      anchor.current,
    )
  }

/** The entries a host that draws its own picker is told about: blocks, images and embeds. */
const isPickerEntry = (command: EditorCommand): boolean => command.group === BLOCKS_GROUP || command.key === "image" || command.key === "embed"

/**
 * An element for the menu to open in. In a shadow root it is a div inside it, so the page's styles
 * cannot reach the menu; elsewhere Lexical's default, the page body, is kept.
 */
function usePortalParent(root: PortalRoot): HTMLElement | undefined {
  const [parent, setParent] = useState<HTMLElement | undefined>(undefined)
  useEffect(() => {
    if (!isShadowRoot(root)) return undefined
    const made = document.createElement("div")
    root.append(made)
    setParent(made)
    return () => { made.remove(); setParent(undefined) }
  }, [root])
  return parent
}

/** Hands an insert to the host: the caret's block (the typed "/query" is already gone) is where the pick goes. */
function askHost(editor: LexicalEditor, handler: NonNullable<ReturnType<typeof useInsertRequest>>): void {
  const key = editor.getEditorState().read(() => $selectedRootBlock()?.getKey() ?? null)
  if (key !== null) requestInsert(editor, { key, place: "caret" }, handler)
}

/**
 * The slash menu: "/" at the start of a block or after a space opens a list of blocks to insert,
 * filtered by what is typed after it. Up and down move through it, Enter or Tab picks, Escape
 * closes, and picking replaces the typed "/query" with the block.
 */
export function SlashMenuPlugin({ commands }: { commands: readonly EditorCommand[] }): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const [query, setQuery] = useState<string | null>(null)
  const triggerFn = useBasicTypeaheadTriggerMatch("/", { minLength: 0 })
  const host = useInsertRequest()
  const parent = usePortalParent(usePortalRoot())
  const options = useMemo(
    () => commands.filter((command) => matchesQuery(command, query ?? "")).map((command) => new SlashOption(command)),
    [commands, query],
  )

  const onSelectOption = useCallback((option: SlashOption, typed: TextNode | null, closeMenu: () => void) => {
    const toHost = host !== undefined && isPickerEntry(option.command)
    editor.update(() => {
      typed?.remove()
      if (!toHost) option.command.run(editor)
    }, toHost ? { discrete: true } : undefined)
    if (toHost) askHost(editor, host)
    closeMenu()
  }, [editor, host])

  return (
    <LexicalTypeaheadMenuPlugin<SlashOption>
      onQueryChange={setQuery}
      onSelectOption={onSelectOption}
      triggerFn={triggerFn}
      options={options}
      menuRenderFn={slashMenuRenderer(options)}
      anchorClassName="su-richtext-slash-anchor"
      {...(parent !== undefined && { parent })}
    />
  )
}
