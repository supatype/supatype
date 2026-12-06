// The colour tokens of @supatype/ui and the classes the parts draw with them.
//
// scripts/gen-tokens.mjs turns this into src/tokens.ts. The classes have to be written out in full in
// the built JavaScript, because Tailwind finds a class by reading its text there: it cannot be built
// from pieces at run time. So the table is expanded here, once, and checked in.
//
// A default is a Tailwind palette entry, "neutral.900" or "white", looked up in the app's own theme
// when the class is compiled (so an app that changed its palette keeps its palette), or
// ["neutral.800", 40] for that colour at 40% opacity.

/** Token name -> default in light mode and in dark mode (one value when both are the same). */
export const TOKENS = {
  background: ["white", "neutral.900"],
  foreground: ["neutral.900", "neutral.100"],
  card: ["white", "neutral.900"],
  popover: ["white", "neutral.900"],
  border: ["neutral.200", "neutral.800"],
  input: ["neutral.300", "neutral.700"],
  ring: ["purple.500"],
  primary: ["purple.600"],
  "primary-hover": ["purple.700"],
  "primary-foreground": ["white"],
  "primary-text": ["purple.600", "purple.400"],
  secondary: ["neutral.100", "neutral.800"],
  "secondary-foreground": ["neutral.700", "neutral.300"],
  muted: ["neutral.100", "neutral.800"],
  "muted-foreground": ["neutral.600", "neutral.400"],
  "subtle-foreground": ["neutral.500", "neutral.400"],
  placeholder: ["neutral.500"],
  accent: ["neutral.100", "neutral.800"],
  "background-hover": ["neutral.50", "neutral.800"],
  "table-head": ["neutral.50", ["neutral.800", 40]],
  skeleton: ["neutral.200", "neutral.800"],
  avatar: ["neutral.200", "neutral.700"],
  destructive: ["red.600"],
  "destructive-hover": ["red.700"],
  "destructive-foreground": ["white"],
  "destructive-text": ["red.500"],
  overlay: [["black", 50]],
  success: ["green.100", "green.900"],
  "success-foreground": ["green.700", "green.300"],
  warning: ["yellow.100", "yellow.900"],
  "warning-foreground": ["yellow.700", "yellow.300"],
  danger: ["red.100", "red.900"],
  "danger-foreground": ["red.700", "red.300"],
  purple: ["purple.100", "purple.900"],
  "purple-foreground": ["purple.700", "purple.300"],
  info: ["blue.100", "blue.900"],
  "info-foreground": ["blue.700", "blue.300"],
}

/** What each token is for, for the README table. */
export const TOKEN_USES = {
  background: "control fill (Input, Select, Textarea, FieldFrame) and secondary Button fill",
  foreground: "body text",
  card: "Card, Modal and CodeBlock fill",
  popover: "Popover fill",
  border: "Card, Popover, CodeBlock and Table borders",
  input: "control borders, Switch track when off, outline Badge",
  ring: "focus ring and focus border, active DropZone",
  primary: "primary Button, Switch track when on, checkbox tick",
  "primary-hover": "primary Button on hover",
  "primary-foreground": "text on primary, Switch thumb",
  "primary-text": "TextLink",
  secondary: "default Badge fill",
  "secondary-foreground": "default Badge text, field labels",
  muted: "disabled control fill",
  "muted-foreground": "ghost Button, ListButton and DropZone text",
  "subtle-foreground": "Table headings, muted TextLink, disabled control text",
  placeholder: "placeholder text",
  accent: "hover and selected fill of ghost Button, ListButton, DisclosureButton",
  "background-hover": "secondary Button on hover",
  "table-head": "Table header row fill",
  skeleton: "Skeleton fill",
  avatar: "Avatar fill",
  destructive: "danger Button",
  "destructive-hover": "danger Button on hover",
  "destructive-foreground": "text on destructive",
  "destructive-text": "error text, invalid control border and ring",
  overlay: "the dimmed layer behind a Modal",
  success: "success Badge fill",
  "success-foreground": "success Badge text",
  warning: "warning Badge fill",
  "warning-foreground": "warning Badge text",
  danger: "danger Badge fill",
  "danger-foreground": "danger Badge text",
  purple: "purple Badge fill",
  "purple-foreground": "purple Badge text",
  info: "info Badge fill",
  "info-foreground": "info Badge text",
}

/** Variant names: the Tailwind variant, and the word the constant's name uses for it. */
export const VARIANTS = {
  hover: "hover",
  focus: "focus",
  "focus-within": "focusWithin",
  "focus-visible": "focusVisible",
  disabled: "disabled",
  placeholder: "placeholder",
  "aria-[invalid=true]": "invalid",
  "enabled:hover": "enabledHover",
}

/**
 * The classes: `[utility, token, variant?, opacity?]`. Each becomes one constant in `tk`, named from
 * the variant, the utility and the token (hover, bg, accent: `hoverBgAccent`), holding the light class
 * and the dark one when the token's two defaults differ.
 */
export const CLASSES = [
  ["bg", "background"], ["bg", "card"], ["bg", "popover"], ["bg", "secondary"], ["bg", "accent"], ["bg", "skeleton"], ["bg", "avatar"],
  ["bg", "table-head"], ["bg", "overlay"], ["bg", "input"], ["bg", "primary"], ["bg", "primary-foreground"], ["bg", "destructive"],
  ["bg", "success"], ["bg", "warning"], ["bg", "danger"], ["bg", "purple"], ["bg", "info"],
  ["bg", "accent", "hover"], ["bg", "accent", "enabled:hover"], ["bg", "background-hover", "hover"], ["bg", "primary-hover", "hover"], ["bg", "destructive-hover", "hover"],
  ["bg", "muted", "disabled"],
  ["text", "foreground"], ["text", "secondary-foreground"], ["text", "muted-foreground"], ["text", "subtle-foreground"],
  ["text", "primary-foreground"], ["text", "primary-text"], ["text", "destructive-foreground"], ["text", "destructive-text"],
  ["text", "success-foreground"], ["text", "warning-foreground"], ["text", "danger-foreground"], ["text", "purple-foreground"], ["text", "info-foreground"],
  ["text", "foreground", "hover"], ["text", "subtle-foreground", "disabled"], ["text", "placeholder", "placeholder"],
  ["border", "border"], ["border", "input"], ["border", "ring"], ["border", "destructive-text"],
  ["border", "ring", "focus"], ["border", "destructive-text", "focus"], ["border", "ring", "focus-within"], ["border", "destructive-text", "aria-[invalid=true]"],
  ["ring", "ring", "focus"], ["ring", "destructive-text", "focus"], ["ring", "ring", "focus-within"], ["ring", "ring", "focus-visible"],
  ["outline", "destructive-text"], ["accent", "primary"],
  // For the field inputs: a tint of a token, which a plain palette class cannot be (bg-primary/10).
  ["bg", "primary", undefined, 10], ["ring", "ring", undefined, 20],
]

/** A default as `{ path, opacity }`: "neutral.900" is `{ path: "neutral.900" }`, ["black", 50] adds `opacity: 50`. */
export function normaliseDefault(value) {
  return Array.isArray(value) ? { path: value[0], opacity: value[1] } : { path: value }
}

/** How a default is written in the README: "neutral.900", or "neutral.800 at 40%". */
export function describeDefault({ path, opacity }) {
  return opacity === undefined ? path : `${path} at ${opacity}%`
}
