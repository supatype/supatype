"use client"

import React, { useCallback, useEffect, useMemo, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { EMBED_PROVIDERS, type EmbedProvider, type SerializedEditorState } from "@supatype/types/lexical"
import { LexicalComposer, type InitialConfigType } from "@lexical/react/LexicalComposer"
import { RichTextPlugin } from "@lexical/react/LexicalRichTextPlugin"
import { ContentEditable } from "@lexical/react/LexicalContentEditable"
import { HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin"
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin"
import { ListPlugin } from "@lexical/react/LexicalListPlugin"
import { LinkPlugin } from "@lexical/react/LexicalLinkPlugin"
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary"
import { HorizontalRulePlugin } from "@lexical/react/LexicalHorizontalRulePlugin"
import { MarkdownShortcutPlugin } from "@lexical/react/LexicalMarkdownShortcutPlugin"
import { TablePlugin } from "@lexical/react/LexicalTablePlugin"
import type { EditorState, EditorThemeClasses, LexicalEditor } from "lexical"
import { EDITOR_NODES } from "./nodes.js"
import { EDITOR_THEME } from "./theme.js"
import { defaultEditorParts, EditorPartsProvider, useEditorParts, type EditorParts } from "./parts.js"
import { EditablePlugin } from "./plugins/EditablePlugin.js"
import { InitialStatePlugin } from "./plugins/InitialStatePlugin.js"
import { ToolbarPlugin, TOOL_GROUPS } from "./plugins/ToolbarPlugin.js"
import { CodeLanguageTool } from "./plugins/CodeLanguagePlugin.js"
import { TableTools } from "./plugins/TableToolsPlugin.js"
import { SlashMenuPlugin } from "./plugins/SlashMenuPlugin.js"
import { insertCommands, slashCommands, type EditorCommand, type InsertOptions } from "./commands.js"
import { ImagePlugin, ImageTools } from "./plugins/ImagePlugin.js"
import { EmbedPlugin, EmbedTools } from "./plugins/EmbedPlugin.js"
import { BlockMenuPlugin, BlockTool } from "./plugins/BlockMenuPlugin.js"
import { BlockToolbarPlugin } from "./plugins/BlockToolbarPlugin.js"
import { ExternalRootPlugin } from "./plugins/ExternalRootPlugin.js"
import { HoverBlockPlugin } from "./plugins/HoverBlockPlugin.js"
import { SyncSelectionPlugin } from "./plugins/SyncSelectionPlugin.js"
import { InsertRequestProvider, type InsertRequestHandler } from "./plugins/insert-request.js"
import { PortalRootProvider } from "./portal-root.js"
import { BlockSelectionPlugin } from "./plugins/BlockSelectionPlugin.js"
import { BlockAppender, EmptyLineInserter, InserterReporter } from "./plugins/InserterPlugin.js"
import { LinkDialogPlugin } from "./plugins/TextFormatTools.js"
import { useEditorFocused } from "./plugins/useEditorFocused.js"
import { InsertBlockTool, InsertMenuPlugin } from "./plugins/InsertMenuPlugin.js"
import type { EditorImages } from "./images.js"
import { BlockConfigProvider } from "./block-config.js"
import type { EditorBlockType, OnSelectBlock, RenderBlock, RenderBlockFields } from "./block-types.js"
import { MARKDOWN_SHORTCUTS } from "./markdown.js"

/**
 * How the editor sits on its page. `boxed` is a field in a form: its "+ Add block" is always under
 * the text. `document` is the editor as part of a page: "+ Add block" shows only while it has focus.
 * `page` is the editor inside someone else's page: no frame, no surface and no appender, the text
 * formats in the floating bar, and a hovered block shows its outline, grip and plus.
 */
export type EditorVariant = "boxed" | "document" | "page"

/**
 * Where the text formats live. `fixed` is a row of buttons above the text. `floating` has no such
 * row: Bold, Italic, Link and a menu of the rest join the floating block bar, as in Gutenberg.
 */
export type EditorToolbar = "fixed" | "floating"

export interface RichTextEditorProps {
  /**
   * The saved document (Lexical JSON). Read on mount only; change `documentKey` to load another.
   * Anything that is not a document, such as a column that was never written, starts empty.
   */
  value?: unknown
  /** Called with the whole document after every edit. Loading `value` is not an edit. */
  onChange: (json: SerializedEditorState) => void
  placeholder?: string | undefined
  /** Added to the frame round the toolbar and the text. */
  className?: string | undefined
  editable?: boolean | undefined
  /** Change when switching documents so Lexical remounts with the new `value`. */
  documentKey?: string | undefined
  /** `id` on the editable surface (e.g. for `<label htmlFor>`). */
  contentEditableId?: string | undefined
  /** The accessible name of the editable surface. Defaults to the placeholder. */
  label?: string | undefined
  /** Classes on the editable surface, replacing `su-richtext-editable`. */
  contentClassName?: string | undefined
  /** The pieces the chrome is drawn with. Any left out are the plain defaults. */
  parts?: Partial<EditorParts> | undefined
  /** How the editor sits on its page. Defaults to `boxed`. */
  variant?: EditorVariant | undefined
  /**
   * Told, while the editor has focus, how to open its insert menu (on a new line after the block
   * that holds the caret), and null when focus leaves. For a host button that inserts into whichever editor is in use.
   */
  onInserter?: ((open: (() => void) | null) => void) | undefined
  /** Where the text formats live. Defaults to `fixed`. */
  toolbar?: EditorToolbar | undefined
  /** The classes Lexical puts on the content. Defaults to the `su-rt-*` classes of the package stylesheet. */
  theme?: EditorThemeClasses | undefined
  /**
   * Where images come from: an upload and a picker over stored images. Without it the slash menu
   * offers no Image, and a document's images still show and are kept.
   */
  images?: EditorImages | undefined
  /**
   * The sites an embed may come from. Defaults to every one Supatype frames: YouTube, Vimeo and
   * CodeSandbox. An empty list takes Embed out of the slash menu; saved embeds still show and are kept.
   */
  embedProviders?: readonly EmbedProvider[] | undefined
  /**
   * The other sites an image may be linked from, such as `images.unsplash.com`. Each adds a link box
   * to the image dialog that takes an https address on one of them. Empty by default: no linking.
   */
  imageHosts?: readonly string[] | undefined
  /**
   * The kinds of block a document may hold, from the field's `Blocks` definition. Each adds an entry
   * to the slash menu under "Blocks". A block of a kind not listed, or any block when none is given,
   * still loads and shows as a card labelled with its type name; it is never dropped.
   */
  blockTypes?: readonly EditorBlockType[] | undefined
  /**
   * Draws the form for a block's fields. Pressing a block's card, or Enter on it, opens it in a
   * popover; `onChange` writes the whole next entry back into the document. Without it a block's
   * card opens nothing. The editor imports no admin: the host supplies the fields.
   */
  renderBlockFields?: RenderBlockFields | undefined
  /**
   * Draws a block node's body in the document, as it will read, in place of the summary card. The
   * editor draws the block's toolbar and selection round it; `onChange` writes the whole next entry.
   * Pressing the frame selects the node, unless the press is on a field inside the body, and keys
   * typed in the body's fields never reach the editor. Without it, and without `onSelectBlock`, a
   * block is a card that opens `renderBlockFields`.
   */
  renderBlock?: RenderBlock | undefined
  /**
   * Told when a block node becomes the selected node, again when its entry changes, and with null
   * when none is selected any more. A host that passes it shows the block's fields itself, in a
   * sidebar, and the fields popover never opens: Enter on the node and inserting a block from the
   * slash menu tell the host instead.
   */
  onSelectBlock?: OnSelectBlock | undefined
  /**
   * An element that already exists, which the editor mounts on in place of the editing area it would
   * render itself, so the text takes the page's own styles. The editor then draws its chrome only.
   */
  rootElement?: HTMLElement | undefined
  /** Where bars, menus and popovers are drawn: a shadow root keeps a page's styles off them. Defaults to the page body. */
  portalRoot?: ShadowRoot | HTMLElement | undefined
  /** Given the Lexical editor once it is made, so a host can drive it. */
  onEditor?: ((editor: LexicalEditor) => void) | undefined
  /**
   * Called in place of the editor's own insert menu, with the root index the new block goes at and
   * the window point the menu would open at. The plus, an empty line's plus and the slash menu's
   * Block, Image and Embed entries use it, so a host can draw one picker for every editor.
   */
  onInsertRequest?: InsertRequestHandler | undefined
  /** The language a block card shows a localised preview value in. */
  locale?: string | undefined
  /** The project's default language: a card falls back to it when its value has no text in `locale`. */
  defaultLocale?: string | undefined
}

/** What the editor can insert beyond text: images from storage or approved sites, and embeds. */
interface EditorMedia {
  images: EditorImages | undefined
  imageHosts: readonly string[]
  embedProviders: readonly EmbedProvider[]
}

const NO_IMAGE_HOSTS: readonly string[] = []

/** The editing area's id, accessible name, classes and placeholder. */
interface EditableTextProps {
  id: string | undefined
  label: string
  className: string
  placeholder: string
}

/** The editing area: the editor's own content editable and placeholder, or the element it was told to mount on. */
function EditingArea({ text: { id, label, className, placeholder }, rootElement }: { text: EditableTextProps; rootElement: HTMLElement | undefined }): React.ReactElement {
  const { Placeholder } = useEditorParts()
  return (
    <RichTextPlugin
      contentEditable={rootElement === undefined
        ? <ContentEditable {...(id !== undefined && { id })} className={className} ariaLabel={label} />
        : <ExternalRootPlugin rootElement={rootElement} />}
      placeholder={rootElement === undefined ? <Placeholder>{placeholder}</Placeholder> : null}
      ErrorBoundary={LexicalErrorBoundary}
    />
  )
}

/** How the editing area is drawn: where it mounts, and whether it sits in the surface part, with the appender. */
interface EditableLayout {
  rootElement: HTMLElement | undefined
  /** Whether the surface part is drawn round the text. The page variant draws no box. */
  surface: boolean
  /** Whether "+ Add block" is offered: `"focused"` only while the editor has focus. */
  appender: boolean | "focused"
}

/**
 * The editable text and its placeholder, in the surface part, inside the box the block toolbar and
 * a block's menu are placed in, with the appender (when editing) below the last block.
 */
function EditableText({ text, anchorRef, layout: { rootElement, surface, appender } }: {
  text: EditableTextProps
  anchorRef: (element: HTMLDivElement | null) => void
  layout: EditableLayout
}): React.ReactElement {
  const { Surface } = useEditorParts()
  const focused = useEditorFocused()
  const area = (
    <div ref={anchorRef} style={{ position: "relative" }}>
      <EditingArea text={text} rootElement={rootElement} />
      {appender !== false && (appender === true || focused) && <BlockAppender />}
    </div>
  )
  return surface ? <Surface>{area}</Surface> : area
}

/** Hands the Lexical editor to the host once, and again if the editor is replaced by a new document. */
function EditorReporter({ report }: { report: (editor: LexicalEditor) => void }): null {
  const [editor] = useLexicalComposerContext()
  useEffect(() => { report(editor) }, [editor, report])
  return null
}

/** The shortcuts as the plugin takes them, built once so it does not re-register on every render. */
const SHORTCUT_TRANSFORMERS = [...MARKDOWN_SHORTCUTS]

/** Said in place of a document the editor cannot read, which it will not save over. */
export const UNREADABLE_NOTICE = "This document holds content this editor cannot show. It is not shown or editable here, so saving cannot lose it."

function editorConfig(documentKey: string, editable: boolean, theme: EditorThemeClasses): InitialConfigType {
  return {
    namespace: `supatype-richtext-${documentKey}`,
    theme,
    nodes: [...EDITOR_NODES],
    editable,
    onError: (err: Error) => { console.error("[RichTextEditor]", err) },
  }
}

/**
 * Whether the document loaded as `documentKey` could not be read. Kept per key, so loading
 * another document starts editable again.
 */
function useUnreadable(documentKey: string): { unreadable: boolean; onUnreadable: (reason: string) => void } {
  const [unreadableKey, setUnreadableKey] = useState<string | null>(null)
  const onUnreadable = useCallback((reason: string) => {
    console.error("[RichTextEditor] the saved document could not be read, so it is not editable:", reason)
    setUnreadableKey(documentKey)
  }, [documentKey])
  return { unreadable: unreadableKey === documentKey, onUnreadable }
}

/** The blocks the toolbar's insert group and the slash menu offer, for what the editor can insert. */
function useBlockLists({ images, embeds, blockTypes }: InsertOptions): { inserts: EditorCommand[]; slash: EditorCommand[] } {
  return useMemo(() => {
    const options: InsertOptions = { images, embeds, ...(blockTypes !== undefined && { blockTypes }) }
    return { inserts: insertCommands(options), slash: slashCommands(options) }
  }, [images, embeds, blockTypes])
}

/** The toolbar: the fixed groups and the `inserts` group, then the tools that show for the block or image at the caret. */
function EditorToolbar({ inserts, hasBlocks }: { inserts: readonly EditorCommand[]; hasBlocks: boolean }): React.ReactElement {
  const groups = useMemo(() => [...TOOL_GROUPS, inserts], [inserts])
  return (
    <ToolbarPlugin groups={groups}>
      <CodeLanguageTool />
      <TableTools />
      <ImageTools />
      <EmbedTools />
      {hasBlocks && <InsertBlockTool />}
      <BlockTool />
    </ToolbarPlugin>
  )
}

/**
 * Every plugin behind the editing area. The slash menu, shortcuts, insert dialogs, block toolbar,
 * inserters and block menu only while editing; those that sit in the box round the text once it is mounted.
 */
function EditorPlugins({ canEdit, floating, hover, slash, media: { images, imageHosts, embedProviders }, anchor }: {
  canEdit: boolean
  /** Whether a hovered block shows its outline, grip and plus. */
  hover: boolean
  /** Whether the text formats are in the floating block bar. */
  floating: boolean
  slash: readonly EditorCommand[]
  media: EditorMedia
  anchor: HTMLElement | null
}): React.ReactElement {
  return (
    <>
      {canEdit && <SyncSelectionPlugin />}
      {canEdit && <SlashMenuPlugin commands={slash} />}
      <HistoryPlugin />
      <ListPlugin />
      <LinkPlugin />
      <HorizontalRulePlugin />
      <TablePlugin hasCellMerge={false} hasCellBackgroundColor={false} hasNestedTables={false} />
      {canEdit && <MarkdownShortcutPlugin transformers={SHORTCUT_TRANSFORMERS} />}
      {canEdit && (images !== undefined || imageHosts.length > 0) && <ImagePlugin images={images} hosts={imageHosts} />}
      {canEdit && embedProviders.length > 0 && <EmbedPlugin providers={embedProviders} />}
      <BlockSelectionPlugin />
      {canEdit && <EmptyLineInserter />}
      {canEdit && floating && <LinkDialogPlugin />}
      {canEdit && anchor !== null && <BlockToolbarPlugin anchor={anchor} formatting={floating} />}
      {canEdit && anchor !== null && <BlockMenuPlugin anchor={anchor} />}
      {canEdit && hover && anchor !== null && <HoverBlockPlugin anchor={anchor} />}
      {canEdit && anchor !== null && <InsertMenuPlugin anchor={anchor} commands={slash} />}
    </>
  )
}

/**
 * The Lexical editor for a `RichText` field. It reads and writes the `SerializedEditorState` JSON a
 * Supatype schema stores.
 *
 * Peer dependencies: `lexical`, `@lexical/react`, `@lexical/rich-text`, `@lexical/list`,
 * `@lexical/link`, `@lexical/selection`, `@lexical/markdown`, `@lexical/code-core`,
 * `@lexical/table`.
 */
export function RichTextEditor({
  value,
  onChange,
  placeholder = "Write something…",
  className,
  editable = true,
  documentKey = "default",
  contentEditableId,
  label,
  contentClassName = "su-richtext-editable",
  parts,
  theme = EDITOR_THEME,
  images,
  embedProviders = EMBED_PROVIDERS,
  imageHosts = NO_IMAGE_HOSTS,
  blockTypes,
  renderBlockFields,
  renderBlock,
  onSelectBlock,
  locale,
  defaultLocale,
  variant = "boxed",
  toolbar: toolbarMode = "fixed",
  onInserter,
  rootElement,
  portalRoot,
  onEditor,
  onInsertRequest,
}: RichTextEditorProps): React.ReactElement {
  const initialConfig = useMemo(() => editorConfig(documentKey, editable, theme), [documentKey, editable, theme])
  const merged = useMemo<EditorParts>(() => ({ ...defaultEditorParts, ...parts }), [parts])
  const handleChange = useCallback((editorState: EditorState) => {
    onChange(editorState.toJSON())
  }, [onChange])
  const { unreadable, onUnreadable } = useUnreadable(documentKey)
  const { inserts, slash } = useBlockLists({
    images: images !== undefined || imageHosts.length > 0,
    embeds: embedProviders.length > 0,
    ...(blockTypes !== undefined && { blockTypes }),
  })
  const blockSettings = useMemo(
    () => ({ blockTypes, renderBlockFields, renderBlock, onSelectBlock, locale, defaultLocale }),
    [blockTypes, renderBlockFields, renderBlock, onSelectBlock, locale, defaultLocale],
  )
  const canEdit = editable && !unreadable
  const [wrapper, setAnchor] = useState<HTMLDivElement | null>(null)
  const anchor = rootElement ?? wrapper
  const page = variant === "page"
  const floating = page || toolbarMode === "floating"
  const { Frame, Notice } = merged
  const toolbar = <EditorToolbar inserts={inserts} hasBlocks={(blockTypes?.length ?? 0) > 0} />
  const layout: EditableLayout = { rootElement, surface: !page, appender: canEdit && !page && (variant === "document" ? "focused" : true) }

  const composer = (
        <LexicalComposer key={documentKey} initialConfig={initialConfig}>
          <BlockConfigProvider settings={blockSettings}>
            {canEdit && !floating && toolbar}
            {unreadable && <Notice>{UNREADABLE_NOTICE}</Notice>}
            <EditablePlugin editable={canEdit} />
            <InitialStatePlugin value={value} onUnreadable={onUnreadable} />
            <EditableText text={{ id: contentEditableId, label: label ?? placeholder, className: contentClassName, placeholder }} anchorRef={setAnchor} layout={layout} />
            <EditorPlugins canEdit={canEdit} floating={floating} hover={page} slash={slash} media={{ images, imageHosts, embedProviders }} anchor={anchor} />
            {canEdit && onInserter !== undefined && <InserterReporter report={onInserter} />}
            {onEditor !== undefined && <EditorReporter report={onEditor} />}
            <OnChangePlugin onChange={handleChange} ignoreSelectionChange />
          </BlockConfigProvider>
        </LexicalComposer>
  )
  const framed = page ? composer : <Frame className={className} editable={canEdit}>{composer}</Frame>
  const hosted = <InsertRequestProvider value={onInsertRequest}>{framed}</InsertRequestProvider>
  return (
    <EditorPartsProvider parts={merged}>
      {portalRoot === undefined ? hosted : <PortalRootProvider root={portalRoot}>{hosted}</PortalRootProvider>}
    </EditorPartsProvider>
  )
}
