# `@supatype/editor`

The rich text editor for Supatype `RichText` fields: one Lexical editor that Studio, AutoForm and
your own app all mount, so the people editing content in Studio and the people using your app see
the same editor and write the same documents.

It reads and writes the Lexical JSON (`SerializedEditorState`) a `RichText` column stores. The
storage format is Lexical's own; nothing about it is specific to this package.

## Install

```bash
npm install @supatype/editor lexical @lexical/react @lexical/rich-text @lexical/list @lexical/link @lexical/selection @lexical/markdown @lexical/code-core @lexical/table
```

React 18 or 19 and the Lexical packages are peer dependencies. The Lexical ones are optional so that
an app which only uses the document helpers (below) does not need them; importing the editor
without them fails at build time.

## Use

```tsx
import { useState } from "react"
import "@supatype/editor/styles.css"
import { RichTextEditor } from "@supatype/editor"
import { emptyRichTextDocument, type SerializedEditorState } from "@supatype/editor/document"

function BodyField(): React.ReactElement {
  const [body, setBody] = useState<SerializedEditorState>(emptyRichTextDocument())
  return <RichTextEditor value={body} onChange={setBody} placeholder="Write your post" />
}
```

| Prop | What it does |
|---|---|
| `value` | The saved document. Read once, on mount; change `documentKey` to load another one. |
| `onChange(document)` | Called with the whole document after every edit. Loading `value` is not an edit. |
| `editable` | `false` shows the document read only, with no toolbar. Can change at any time. |
| `documentKey` | Change it to load a different document into a mounted editor. |
| `placeholder` | Shown in an empty editor. |
| `label` | The accessible name of the editing area. Defaults to the placeholder. |
| `contentEditableId` | `id` on the editing area, for a `<label htmlFor>`. |
| `className` | Added to the frame round the toolbar and the text. |
| `contentClassName` | Classes on the editing area, in place of `su-richtext-editable`. |
| `parts` | The pieces the editor's chrome is drawn with (see [Your own parts](#your-own-parts)). |
| `theme` | The classes Lexical puts on the content (see [Your own theme](#your-own-theme)). |
| `images` | Where images come from: `upload(file)` and a `Picker` (see [Images](#images)). |
| `embedProviders` | The sites an embed may come from. Defaults to `["youtube", "vimeo", "codesandbox"]` (see [Embeds](#embeds)). |
| `imageHosts` | Other sites an image may be linked from, such as `images.unsplash.com`. Empty by default (see [Images](#images)). |
| `blockTypes` | The kinds of block a document may hold: `{ name, label, icon?, preview? }` each. One slash entry per kind (see [Blocks](#blocks)). |
| `renderBlock` | `({ block, selected, editable, onChange }) => ReactNode`: draws a block node's body in the document, in place of its card (see [Blocks](#blocks)). |
| `onSelectBlock` | `(selected: { key, block, onChange } \| null) => void`: told which block node is selected; with it the fields popover never opens (see [Blocks](#blocks)). |
| `renderBlockFields` | `(block, onChange) => ReactNode`: the form for a block's fields, shown in a popover on its card (see [Blocks](#blocks)). |
| `locale` | The language a block card's localised preview text is shown in. |
| `defaultLocale` | The project's default language, which a card falls back to when its value has no text in `locale`. With neither set, the first language with text is shown. |

### The slash menu

Type `/` at the start of a line or after a space and a menu of blocks opens: headings 1 to 3,
bullet list, numbered list, quote, code block, table, image (when the editor is given `images` or
`imageHosts`), embed (when at least one provider is allowed) and divider. Typing after the `/` filters it, the arrow keys move through it, Enter or Tab picks, and Escape closes it. Picking replaces what was typed with the block.

The toolbar has a button for each of the same blocks after the lists: quote, code block, table,
image, embed and divider, with image and embed shown on the same terms.

### Moving and changing blocks

While editing, a small toolbar floats above the top-level block that holds the caret, or the selected
block node. It shows the block's kind (for text kinds, press it to list Turn into paragraph, heading
1 to 3, bullet list, numbered list, quote and code block), a grip, Move up, Move down and More. Drag
the grip to move the block: a line shows where it will land, dropping moves it in one undo step, and
Escape or letting go outside the editor changes nothing. More opens the block's menu: Move up, Move
down, Duplicate, Delete, and Turn into each kind the block is not. A table, image, embed or divider
can be moved, copied and deleted, not turned into text. A Supatype block is the same. The toolbar's
Block actions button opens the same menu for the block the caret is in, so it is reachable from the
keyboard: the arrow keys move through it, Enter picks, and Escape closes it. The menus open over the
page, so a frame that hides what spills past its edge does not cut them off. A menu moves up to fit
when the block is near the bottom of the window, and closes when the page scrolls or the window is
resized.

Adding blocks: an empty line that holds the caret shows a plus at its right end, "+ Add block" sits
below the last block, and the toolbar's Insert block button and the slash menu work as before. The
plus and the appender open the same list as the slash menu. There is no gutter: the text starts at the
normal padding.

### Markdown shortcuts

Markdown typed at the start of a line turns into the block as you type: `# ` to `###### ` for a
heading, `> ` for a quote, `- ` or `* ` for a bullet list, `1. ` for a numbered list, three
backticks and an optional language (` ```ts `) for a code block, and `---` for a divider, each
followed by a space. Inline, `**bold**`, `*italic*`, `~~struck~~` and `` `code` `` format
the words between the marks. The shortcuts are off in a read-only editor.

### Code blocks

A code block saves its language in the node's `language` field. While the caret is in one, the
toolbar shows the language; press it to change it. The renderers print the block as
`<pre><code class="language-ts">`, so a highlighter such as Prism or Shiki can colour it on the
page. The editor does not colour code itself.

### Tables

The slash menu's Table inserts three rows of three with a header row, and the caret goes into the
first cell. While the caret is in a table the toolbar adds a row below, adds a column to the right,
and deletes the row or column the caret is in. Cells are never merged. The renderers print the
first row as `<thead>` when it holds header cells.

### Images

An image is saved as an `image` node holding its storage object and its public URL:

```json
{ "type": "image", "version": 1, "src": "https://…/storage/v1/object/public/images/bio/door.jpg",
  "altText": "A red door", "bucket": "images", "path": "bio/door.jpg", "width": 1200, "height": 800 }
```

The editor never stores an image inside the document: there is no data URL, and an address that
is not http, https or a path is refused. Alt text is required, and as each locale of a
`Localized<RichText>` field is a document of its own, each locale has its own. The toolbar's Alt
button changes it while the image is selected.

Pass `images` to say where images come from. Studio and AutoForm pass their own; your app can too:

```tsx
<RichTextEditor
  value={body}
  onChange={setBody}
  images={{
    upload: async (file) => {
      const path = `posts/${Date.now()}-${file.name}`
      const { error } = await client.storage.from("images").upload(path, file)
      if (error) throw new Error(error.message)
      const src = client.storage.from("images").getPublicUrl(path).data.publicUrl
      return { src, bucket: "images", path }
    },
  }}
/>
```

`Picker` is a component given `onPick(asset)` and `onClose()`, for choosing an image already
stored. Without `images` the slash menu has no Image, and a document's images still show and are
kept. `OPEN_IMAGE_DIALOG_COMMAND` opens the insert dialog from a button of your own.

To let people link an image from another site, list the site in `imageHosts`. The dialog then has a
link box that takes an https address on one of those sites. A linked image is saved with an empty
`bucket` and `path`. An address that starts `//` is refused everywhere. `RichText` on the page takes
`imageHosts` too and leaves out images from any other site, uploaded ones included, so add your
storage host to that list or pass `resolveImage`.

```tsx
<RichTextEditor value={body} onChange={setBody} imageHosts={["images.unsplash.com"]} />
```

### Embeds

Embed asks for a link and an optional caption, and inserts them once the link is a page on an
allowed provider: YouTube, Vimeo or CodeSandbox. It is saved as the link, the provider and the
caption, which is left out when there is none:

```json
{ "type": "embed", "version": 1, "url": "https://www.youtube.com/watch?v=M7lc1UVf-VE", "provider": "youtube", "caption": "The launch talk" }
```

The caption is plain text. While an embed is selected the toolbar has a Caption button to change it;
saving it blank removes it. In a `Localized<RichText>` field each language has its own caption.

The editor shows an embed as the provider's name and the link. It never frames the page, so
nothing from another site runs while a record is edited. `<RichText>` from `@supatype/react` and
`renderRichText` from `@supatype/common` frame it, on an address they build from the link on the
provider's own embed host, never the saved one. Pass them `embedProviders` to allow fewer; an embed
from a provider left out prints as a plain link. No third-party script is ever added. An embed with
a caption prints in a `<figure class="su-embed-figure">` with the caption in a `<figcaption>`;
one without prints as before.

```tsx
<RichTextEditor value={doc} onChange={save} embedProviders={["youtube", "vimeo"]} />
```

An empty list takes Embed out of the slash menu. `OPEN_EMBED_DIALOG_COMMAND` opens the insert
dialog from a button of your own.

### Blocks

A `RichText` field can hold blocks of the kinds a `Blocks` field holds, each as a node of its own
directly under the document root, like an image or an embed. It is saved as the same entry a
`Blocks` column stores, wrapped in a node:

```json
{ "type": "supatype-block", "version": 1, "block": { "type": "hero", "data": { "heading": "Hi" } } }
```

The node keeps `data` exactly as it was saved, keys the editor does not know included. The shape is
`SerializedSupatypeBlockNode` from `@supatype/types/lexical`, and `SupatypeBlockNode`,
`$createSupatypeBlockNode` and `$isSupatypeBlockNode` are exported for code that edits the
document.

```tsx
import { RichTextEditor, type EditorBlockType, type RenderBlockFields } from "@supatype/editor"

const blockTypes: EditorBlockType[] = [
  { name: "hero", label: "Hero banner", icon: "★", preview: { title: "heading", subtitle: "tagline" } },
]

const renderBlockFields: RenderBlockFields = (block, onChange) => (
  <input
    value={String(block.data["heading"] ?? "")}
    onChange={(e) => { onChange({ ...block, data: { ...block.data, heading: e.target.value } }) }}
  />
)

<RichTextEditor value={doc} onChange={save} blockTypes={blockTypes} renderBlockFields={renderBlockFields} />
```

```ts
type EditorBlockType = {
  name: string
  label: string
  icon?: string
  preview?: { title?: string; subtitle?: string; media?: string }
}
type RenderBlockFields = (block: BlockEntry, onChange: (next: BlockEntry) => void) => ReactNode
```

- `blockTypes` adds one entry per kind, with its label and icon, under a "Blocks" heading in the slash
  menu. Picking one inserts the block with `data: {}` and, when `renderBlockFields` is given, opens
  its popover. The icon is drawn by the `BlockIcon` part (see [Your own parts](#your-own-parts)); the default draws `icon` when it
  is a glyph or emoji of at most two characters, and a default mark for anything longer.
- `preview` names fields of the block, as the `Blocks` preview hint does. The card shows the `title`
  and `subtitle` fields' text. A localised value (`{ "en": "Hi", "de": "Hallo" }`) shows the entry for
  `locale`, else the one for `defaultLocale`, or the first non-empty one when neither is set. `media` is read by hosts that draw their own cards; the editor's
  card shows text only.
- `renderBlockFields` is how a host supplies the fields: the editor imports no admin. Pressing a card,
  or Enter on a selected one, opens the returned form in a popover anchored to the card, and
  `onChange(next)` writes the whole entry back as one edit. Without it a card opens nothing. A
  read-only editor opens nothing either. Draw the popover yourself with the `Popover` part.
- `renderBlock` draws the block's body in the document, inside a frame that carries the theme's
  `block` and `blockSelected` classes. Pressing the frame selects the node, unless the press is on an
  input, textarea, select, button or editable element in the body. Keys, text, paste and undo typed
  in a field in the body belong to the field: they never reach the editor, so they cannot delete,
  split or move the node. `onChange(next)` writes the whole entry back as one edit that leaves the
  page's selection alone. With it the fields popover does not open.
- `onSelectBlock` is called with `{ key, block, onChange }` when a block node becomes the selected
  node, again when its entry changes, and with `null` when no block node is selected any more or the
  editor goes away. A host that passes it shows the fields itself, in a sidebar. Enter on the node
  calls it again, and a block inserted from the slash menu is selected and reported; the popover
  never opens. A node that could not be read is not drawn by `renderBlock` and is not reported.
- A block whose type is not in `blockTypes`, or any block when `blockTypes` is not given, still loads
  and shows a card labelled with its type name, and is saved back unchanged.
- The block menu (Move up, Move down, Duplicate, Delete) works on a block. It has no Turn into.

### A document the editor cannot show

A `RichText` column holds whatever JSON was written to it, and an API client can write a node type
the editor does not register. The editor does not show such a document half loaded: it shows a
notice instead of the text and is not editable, so saving the record cannot lose what it holds.

## Styling

Import the stylesheet once, before your own CSS:

```ts
import "@supatype/editor/styles.css"
```

With no `parts` and no `theme`, the editor renders plain `su-richtext` and `su-rt-*` classes, styled
by that file and themed with CSS custom properties on `:root` or any ancestor:

| Property | Default | Used for |
|---|---|---|
| `--su-rt-border` | `#e5e7eb` | toolbar, surface and button borders |
| `--su-rt-border-width` | `1px` | toolbar and surface border width |
| `--su-rt-radius` | `6px` | corner radius (buttons use two thirds of it) |
| `--su-rt-bg` | `#ffffff` | editing surface, menus and dialogs |
| `--su-rt-toolbar-bg` | `#f9fafb` | toolbar strip, notices, the selected menu entry |
| `--su-rt-button-bg` | `--su-rt-bg` | toolbar buttons |
| `--su-rt-fg` | inherited | toolbar button and dialog text |
| `--su-rt-muted` | `#6b7280` | placeholder and notice text |
| `--su-rt-accent` | `#2563eb` | links, toolbar button hover, the primary dialog button |
| `--su-rt-min-height` | `8rem` | editing surface height |
| `--su-rt-pad-y`, `--su-rt-pad-x` | `0.75rem`, `1rem` | editing surface padding |

### Your own parts

`parts` swaps the elements the editor's chrome is drawn with for your design system's, the way
Studio and AutoForm draw it with theirs. Any part left out stays the plain default.

| Part | Props it is given |
|---|---|
| `Frame` | `className`, `editable`, `children`: the box round the toolbar and the text |
| `Toolbar` | `aria-label`, `children`: must render `role="toolbar"` |
| `ToolbarDivider` | none |
| `ToolButton` | `label`, `onMouseDown`, `onClick`, `disabled`, `children`: one toolbar button |
| `Surface` | `children`: the box the text sits in; must be `position: relative` |
| `Placeholder` | `children` |
| `Notice` | `children`: must render `role="status"` |
| `ActionButton` | `variant` (`primary`, `secondary`), `onClick`, `disabled`, `children` |
| `TextInput` | `id`, `value`, `onChange`, `placeholder`, `aria-label`, `autoFocus` |
| `Dialog` | `label`, `onClose`, `children` |
| `Menu` | `role` (`listbox`, `menu`), `aria-label`, `children` |
| `MenuItem` | `role` (`option`, `menuitem`), `selected`, `onClick`, `onMouseEnter`, `id`, `children` |
| `DragHandle` | `label`, `onDragStart`, `onDragEnd`, `children`: the grip on the block toolbar. It must render a `draggable` element, pass both drag handlers to it, show its own grab cursor (the default sets it inline, so no stylesheet can override it) and leave the default of a mouse down alone, since a browser starts no drag from a prevented press |
| `FloatingToolbar` | `aria-label`, `children`: the small bar over a block. The editor fixes it on the window; the part draws the bar and must render `role="toolbar"` |
| `BlockIcon` | `name`: a block kind's icon, on its card and its slash entry. The default draws a glyph of at most two characters, else a default mark. A host that maps icon names to its own icons renders those and falls back to the exported `DefaultBlockIcon` for a name it does not know |
| `Popover` | `label`, `anchor` (the block's card), `onClose`, `children`: not modal; must render `role="dialog"`, and call `onClose` on Escape and on a press outside it and `anchor` (the exported `useOutsidePress(ref, close, anchor)` does the second, and `AnchoredPopover` does the whole of it: it places the panel, handles both dismissals and takes a `Shell` component that draws the box, so a host supplies only its look) |

### Your own theme

`theme` is Lexical's theme object: the class names put on headings, lists, links, text formats and
the rest. Pass utility classes to keep the document's type scale with your design system.
`EDITOR_THEME` is the default, and lists every key the editor uses.

## Document helpers

`@supatype/editor/document` never imports Lexical, so a server or a renderer can use it with no
Lexical installed:

| Export | What it is |
|---|---|
| `emptyRichTextDocument()` | an empty document (one empty paragraph) |
| `stringToRichTextDocument(text)` | plain text to a document of one paragraph; never parses HTML |
| `normalizeRichTextDefault(value)` | a stored default (document, JSON string or plain string) to a document, or `null` |
| `richTextIsEmpty(document)` | true when a document has no visible text |
| `nodeTypesOf(document)` | every node `type` a document holds |
| `SerializedEditorState`, `SerializedLexicalNode` | the document JSON types |

To print a saved document, use `RichText` from `@supatype/react` or `renderRichText` from
`@supatype/common/richtext`; both escape every text run and never print HTML from the document.

## Moving from `@supatype/ui`

The editor used to live in `@supatype/ui`. Those imports still work, marked deprecated:

| Was | Now |
|---|---|
| `import { RichTextEditor } from "@supatype/ui/rich-text"` | `import { RichTextEditor } from "@supatype/editor"` |
| `import { emptyRichTextDocument } from "@supatype/ui"` | `import { emptyRichTextDocument } from "@supatype/editor/document"` |
| `import "@supatype/ui/styles.css"` | `import "@supatype/editor/styles.css"` |

Saved documents need no change.
