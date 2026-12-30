# Brochure pages and Galley

Start from the brochure template. A page is a record with a `Blocks<>` field and drafts; the site
is static and rebuilds when a page is published (`site: { rebuild: true }`).

To add a block type, declare it and add it to the `Blocks<>` union, then draw it.

`supatype/schema/index.ts`:

```ts
import type { Block, Blocks, Lte, Model, Now, Optional, Role, Slug, Timestamp, Unique, UUID } from "@supatype/types"

export type QuoteBlock = Block<"quote", { quote: string; attribution: Optional<string> }, { label: "Quote" }>

export type Page = Model<{
  id: UUID
  title: string
  slug: Unique<Slug<"title">>
  body: Blocks<QuoteBlock>
  published_at: Optional<Timestamp>
}, {
  versions: { drafts: true }
  site: { rebuild: true; visibleAt: "published_at" }
  access: { read: Lte<"published_at", Now>; create: Role<"admin">; update: Role<"admin">; delete: Role<"admin"> }
}>
```

## What Galley reads from the page

| Attribute | On | Value |
| --- | --- | --- |
| `data-supatype-blocks` | the element holding a list of blocks | the field name, such as `body` |
| `data-supatype-block` | each block | its position, from 0 |
| `data-supatype-field` | an element holding one plain text | the field name, such as `quote` |

The marked text element must hold text only. The page also has to:

1. Start the visual editor (`createBridge` from `@supatype/visual-editor`) with Studio's origin.
2. Repaint from the `supatype:live` event, keeping the elements that can stay (`src/blocks/morph.ts`
   in the template), so that typing does not lose the caret.
3. Allow Studio to frame it (`frame-ancestors`).
4. Have a preview address for `Page` in Studio's settings (`admin.livePreview`), such as
   `https://your-site.example.com/preview/`.

Editing text on the page works for plain fields. In-page rich text editing needs React's `RichText`.
