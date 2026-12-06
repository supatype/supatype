# `@supatype/ui`

React components for Supatype apps: `Button` and the other basic parts a form is drawn from, the
form controls `Input`, `Select`, `Textarea` and `Checkbox`, `Card`, `Badge`, `Table`, `Skeleton`, a
`ThemeProvider`, and a Lexical rich text editor that reads and writes the `RichText` JSON a Supatype
schema stores.

## Install

```bash
npm install @supatype/ui
```

React 18 or 19 is a peer dependency. The rich text editor also needs Lexical; install it only if
you use the editor (see [Rich text editor](#rich-text-editor)).

## Styling: Tailwind is required

Every component except the rich text editor is styled with Tailwind utility classes (arbitrary-value
classes such as `bg-[color:var(--st-primary,theme(colors.purple.600))]`, which read the colour tokens
in [Colours](#colours)). The package ships those class names in its JavaScript, not as compiled CSS,
so your app's Tailwind build has to see them. Without that step the components render unstyled.

### Tailwind v4

Tailwind v4 does not scan `node_modules`, so register the package with `@source` in the CSS file
that imports Tailwind:

```css
/* app/globals.css */
@import "tailwindcss";
@source "../node_modules/@supatype/ui/dist";
```

The `@source` path is resolved relative to the CSS file it appears in, not to the project root.
From `app/globals.css` the `node_modules` folder is one level up, hence `../`; from
`src/styles/index.css` it would be `../../node_modules/@supatype/ui/dist`. In a monorepo, point it
at whichever `node_modules` actually holds the package.

### Tailwind v3

Add the package to `content` in `tailwind.config.js`:

```js
export default {
  content: [
    "./src/**/*.{ts,tsx}",
    "./node_modules/@supatype/ui/dist/**/*.js",
  ],
}
```

### Dark mode

`ThemeProvider` switches themes by toggling a `dark` class on `<html>`. Tailwind's `dark:` variant
has to follow that class rather than the operating system setting:

- v4: add `@custom-variant dark (&:where(.dark, .dark *));` after `@import "tailwindcss";`
- v3: set `darkMode: "class"` in `tailwind.config.js`

## Colours

Every colour a part draws with is a token: a CSS variable named `--st-<token>`. You set nothing to get
the default look. Each class reads its variable and falls back to a colour from your own Tailwind
theme, so an app that only points Tailwind at the package (the `@source` or `content` step above)
renders the colours it always did, in light and in dark.

To retheme, set the variables on `:root`, and under `.dark` for dark mode:

```css
:root {
  --st-primary: #2563eb;
  --st-primary-hover: #1d4ed8;
  --st-ring: #2563eb;
}

.dark {
  --st-background: #0a0a0a;
  --st-card: #0a0a0a;
}
```

A value is a whole CSS colour (hex, `rgb()`, `hsl()`, `oklch()`), not a list of channels. A variable set
on `:root` applies in dark mode too, until `.dark` sets it again. Set only what you want to change;
every other token keeps its default. The defaults below are Tailwind palette entries: `neutral.900` is
`neutral-900`, and `neutral.800 at 40%` is that colour at 40% opacity.

<!-- tokens:start -->
| Variable | Light default | Dark default | Used for |
|---|---|---|---|
| `--st-background` | white | neutral.900 | control fill (Input, Select, Textarea, FieldFrame) and secondary Button fill |
| `--st-foreground` | neutral.900 | neutral.100 | body text |
| `--st-card` | white | neutral.900 | Card, Modal and CodeBlock fill |
| `--st-popover` | white | neutral.900 | Popover fill |
| `--st-border` | neutral.200 | neutral.800 | Card, Popover, CodeBlock and Table borders |
| `--st-input` | neutral.300 | neutral.700 | control borders, Switch track when off, outline Badge |
| `--st-ring` | purple.500 | purple.500 | focus ring and focus border, active DropZone |
| `--st-primary` | purple.600 | purple.600 | primary Button, Switch track when on, checkbox tick |
| `--st-primary-hover` | purple.700 | purple.700 | primary Button on hover |
| `--st-primary-foreground` | white | white | text on primary, Switch thumb |
| `--st-primary-text` | purple.600 | purple.400 | TextLink |
| `--st-secondary` | neutral.100 | neutral.800 | default Badge fill |
| `--st-secondary-foreground` | neutral.700 | neutral.300 | default Badge text, field labels |
| `--st-muted` | neutral.100 | neutral.800 | disabled control fill |
| `--st-muted-foreground` | neutral.600 | neutral.400 | ghost Button, ListButton and DropZone text |
| `--st-subtle-foreground` | neutral.500 | neutral.400 | Table headings, muted TextLink, disabled control text |
| `--st-placeholder` | neutral.500 | neutral.500 | placeholder text |
| `--st-accent` | neutral.100 | neutral.800 | hover and selected fill of ghost Button, ListButton, DisclosureButton |
| `--st-background-hover` | neutral.50 | neutral.800 | secondary Button on hover |
| `--st-table-head` | neutral.50 | neutral.800 at 40% | Table header row fill |
| `--st-skeleton` | neutral.200 | neutral.800 | Skeleton fill |
| `--st-avatar` | neutral.200 | neutral.700 | Avatar fill |
| `--st-destructive` | red.600 | red.600 | danger Button |
| `--st-destructive-hover` | red.700 | red.700 | danger Button on hover |
| `--st-destructive-foreground` | white | white | text on destructive |
| `--st-destructive-text` | red.500 | red.500 | error text, invalid control border and ring |
| `--st-overlay` | black at 50% | black at 50% | the dimmed layer behind a Modal |
| `--st-success` | green.100 | green.900 | success Badge fill |
| `--st-success-foreground` | green.700 | green.300 | success Badge text |
| `--st-warning` | yellow.100 | yellow.900 | warning Badge fill |
| `--st-warning-foreground` | yellow.700 | yellow.300 | warning Badge text |
| `--st-danger` | red.100 | red.900 | danger Badge fill |
| `--st-danger-foreground` | red.700 | red.300 | danger Badge text |
| `--st-purple` | purple.100 | purple.900 | purple Badge fill |
| `--st-purple-foreground` | purple.700 | purple.300 | purple Badge text |
| `--st-info` | blue.100 | blue.900 | info Badge fill |
| `--st-info-foreground` | blue.700 | blue.300 | info Badge text |
<!-- tokens:end -->

### How a default is found

A default is a Tailwind `theme()` lookup written inside the variable's fallback, for example
`bg-[color:var(--st-card,theme(colors.white))]`. Tailwind resolves it while it compiles your CSS:

- **Tailwind v3** replaces `theme(colors.neutral.900)` with the colour in your `tailwind.config`
  theme: `#171717` for the default palette, or your own value if you changed `neutral`.
- **Tailwind v4** keeps `theme()` lookups in arbitrary values and resolves them from the theme's
  `--color-*` values when it compiles: `oklch(20.5% 0 none)` for the default palette, or what your
  `@theme` block sets. It is the value that is copied in, not a live link to `--color-neutral-900`, so
  to change a part's colour at run time set its `--st-*` variable.

Tints (the fill of `table-head` and `overlay`) use `color-mix()`, which every browser that runs
Tailwind v4 supports. Callers can still restyle one part with a class: `className="bg-red-500"`
replaces the token's fill (see below).

### Studio's names

The token names follow Studio's: `background`, `foreground`, `card`, `popover`, `primary` and
`primary-foreground`, `secondary` and `secondary-foreground`, `muted` and `muted-foreground`, `accent`,
`destructive` and `destructive-foreground`, `destructive-text`, `border`, `input` and `ring`. Studio keeps
its colours as HSL channels (`--primary: 263 70% 50%`), so a Studio theme maps each one across with
`--st-primary: hsl(var(--primary));`. `card-foreground`, `popover-foreground` and `accent-foreground`
have no token yet because no part draws text on those fills.

## Stylesheet

Import the package stylesheet once, before your own CSS, so your rules can override it:

```ts
import "@supatype/ui/styles.css"
```

or, from CSS:

```css
@import "@supatype/ui/styles.css";
```

It holds the rich text editor's styles. The editor is themed with CSS custom properties, which you
can set on `:root` or on any ancestor of the editor:

| Property | Default | Used for |
|---|---|---|
| `--su-rt-border` | `#e5e7eb` | toolbar, surface and button borders |
| `--su-rt-border-width` | `1px` | toolbar and surface border width |
| `--su-rt-radius` | `6px` | corner radius (buttons use two thirds of it) |
| `--su-rt-bg` | `#ffffff` | editing surface |
| `--su-rt-toolbar-bg` | `#f9fafb` | toolbar strip |
| `--su-rt-button-bg` | `--su-rt-bg` | toolbar buttons |
| `--su-rt-fg` | inherited | toolbar button text |
| `--su-rt-muted` | `#6b7280` | placeholder text |
| `--su-rt-accent` | `#2563eb` | links and toolbar button hover |
| `--su-rt-min-height` | `8rem` | editing surface height |
| `--su-rt-pad-y`, `--su-rt-pad-x` | `0.75rem`, `1rem` | editing surface padding |

## Exports

From `@supatype/ui`:

| Export | What it is |
|---|---|
| `Button`, `ButtonProps` | button with `variant` (`primary`, `secondary`, `ghost`, `danger`) and `size` (`xs`, `icon`, `sm`, `md`, `lg`) |
| `cn` | joins class names and resolves conflicts (clsx, then tailwind-merge), as every part does |
| `buttonClass` | the class string of a button's face, for an element that is not a `<button>` but should look like one |
| `IconButton`, `IconButtonProps` | button whose whole face is a glyph; `label` is its accessible name and tooltip |
| `ButtonLink`, `ButtonLinkProps` | `<a href>` that wears a `Button`'s `variant` and `size` |
| `TextLink`, `TextLinkProps` | words that read as a link: an anchor with `href`, a `type="button"` button without; `tone` (`primary`, `muted`) |
| `ListButton`, `ListButtonProps` | one full-width choice in a vertical list; `selected` sets `aria-current` |
| `DisclosureButton`, `DisclosureButtonProps` | header of something that opens in place; `open` sets `aria-expanded` |
| `Switch`, `SwitchProps` | `role="switch"` on/off button with `checked`, `onChange(checked)` and `label` |
| `FieldFrame` | a bordered box that looks like one input around several parts, and lights while any has focus |
| `FileInput`, `FileInputProps` | hidden file chooser opened through its `ref`; `onFiles` hears the chosen files |
| `Popover` | panel dropping below its `relative` parent, over what follows |
| `DropZone`, `DropZoneProps` | dashed outline for dropping or choosing a file; `active` lights it |
| `Modal`, `ModalProps` | labelled dialog over the page that closes on Escape or a click outside |
| `Avatar`, `AvatarProps` | initials in a circle; `size` (`sm`, `md`, `lg`) |
| `CodeBlock` | monospace block that keeps line breaks and scrolls sideways |
| `WithheldValue`, `WithheldValueProps` | a padlock for a value a field rule kept back; `access` is `hidden` (certain) or `unknown` (hidden or empty) |
| `Input`, `InputProps` | text input with optional `label` and `error` |
| `Select`, `SelectProps` | native `<select>` with optional `label` and `error`; pass `<option>` children |
| `Textarea`, `TextareaProps` | multi-line text input with optional `label` and `error`; `face="code"` sets it in monospace |
| `Checkbox`, `CheckboxProps` | native checkbox with its `label` beside it and optional `error` |
| `Card`, `CardProps` | bordered container with `padding` (`none`, `sm`, `md`, `lg`) |
| `Badge`, `BadgeProps` | pill label with `variant` (`default`, `success`, `warning`, `danger`, `purple`, `info`, `outline`) |
| `Table`, `THead`, `TBody`, `Tr`, `Th`, `Td` | styled native table parts; props `TableProps`, `TableSectionProps`, `TrProps`, `ThProps`, `TdProps` |
| `Skeleton` | pulsing loading placeholder |
| `ThemeProvider`, `useTheme` | light, dark or system theme, saved in `localStorage` |
| `emptyRichTextDocument` | an empty rich text document (one empty paragraph) |
| `stringToRichTextDocument` | plain text to a rich text document |
| `normalizeRichTextDefault` | turns a stored default (document, JSON string or plain string) into a document, or `null` |
| `richTextIsEmpty` | true when a document has no text |
| `SerializedEditorState`, `SerializedLexicalNode` | the rich text JSON types |

None of these import Lexical.

## Form controls

`Input`, `Select`, `Textarea` and `Checkbox` wrap the native element, forward their ref to it and
accept all of its props, so they work with `value`/`onChange`, `defaultValue`, `name` and form
libraries that register through a ref. Each takes an optional `label` and `error`:

- With no `id`, the control gets a unique one from `React.useId()`, and the label points at it.
  Pass `id` to choose your own.
- With an `error`, the control sets `aria-invalid` and adds the error text's id
  (`<control id>-error`) to `aria-describedby`, keeping any `aria-describedby` you pass.

```tsx
import { Checkbox, Input, Select, Textarea } from "@supatype/ui"

<Input label="Email" type="email" name="email" error={errors.email} />

<Select label="Role" name="role" defaultValue="member">
  <option value="member">Member</option>
  <option value="admin">Admin</option>
</Select>

<Textarea label="Bio" name="bio" rows={4} />

<Checkbox label="Send me product updates" name="updates" defaultChecked />
```

`Select` is the browser's own `<select>`, so it keeps native keyboard handling, mobile pickers and
form submission. `Checkbox` puts its label to the right of the box; clicking either toggles it.

## Links and parts without a router

`ButtonLink` and `TextLink` render a plain `<a href>`, and nothing in the package imports a router.
In an app with a router, give the router's link the button's face with `buttonClass`:

```tsx
import { Link } from "react-router-dom"
import { buttonClass, TextLink } from "@supatype/ui"

<Link to="/posts" className={buttonClass({ variant: "primary" })}>Posts</Link>
<TextLink href="https://supatype.io/docs">Docs</TextLink>
```

Every part takes `className`. Classes are merged with [tailwind-merge](https://github.com/dcastil/tailwind-merge),
so a class you pass replaces a built-in class that sets the same property: `className="h-6 w-6"` on an
`IconButton` leaves no `h-7 w-7`, and `className="bg-red-500"` replaces the token fill. The same
helper is exported as `cn(...classes)` for your own components. A part that has a different fill in
dark mode keeps its `dark:` class, so also pass a `dark:` class when you replace one of those.

## Table

`Table`, `THead`, `TBody`, `Tr`, `Th` and `Td` render `<table>`, `<thead>`, `<tbody>`, `<tr>`,
`<th>` and `<td>` with the package's borders and type scale, and accept each element's own props.
They fetch, sort and page nothing: map your rows into them.

```tsx
import { Table, TBody, Td, Th, THead, Tr } from "@supatype/ui"

<Table aria-label="Users">
  <THead>
    <Tr>
      <Th scope="col">Name</Th>
      <Th scope="col">Email</Th>
    </Tr>
  </THead>
  <TBody>
    {users.map((user) => (
      <Tr key={user.id}>
        <Td>{user.name}</Td>
        <Td>{user.email}</Td>
      </Tr>
    ))}
  </TBody>
</Table>
```

## Rich text editor

`RichTextEditor` has its own entry point so that apps which never use it do not need Lexical:

```bash
npm install lexical @lexical/react @lexical/rich-text @lexical/list @lexical/link @lexical/selection
```

```tsx
import { useState } from "react"
import "@supatype/ui/styles.css"
import { RichTextEditor } from "@supatype/ui/rich-text"
import { emptyRichTextDocument, type SerializedEditorState } from "@supatype/ui"

function BodyField(): React.ReactElement {
  const [body, setBody] = useState<SerializedEditorState>(emptyRichTextDocument())
  return <RichTextEditor value={body} onChange={setBody} placeholder="Write your post" />
}
```

`value` is read once, on mount. To load a different document into a mounted editor, change
`documentKey`. Pass `editable={false}` to render a document read only, with no toolbar; `editable`
can change at any time.

The Lexical packages are optional peer dependencies: your package manager will not install or warn
about them, and importing `@supatype/ui/rich-text` without them fails at build time.
