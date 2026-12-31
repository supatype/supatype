/**
 * Each app builder template keeps every colour, font, radius and spacing value in one theme file,
 * named as @supatype/ui's tokens are. These are the checks on those files, and on there being no
 * colour anywhere else.
 */
import { readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { files, ROOT, TEMPLATES } from "./support/builder-templates.js"

const THEME_FILES: Record<string, string> = { "web-app": "src/theme.css", brochure: "src/theme.css", mobile: "src/theme.ts" }
const MODES = ["light", "dark"] as const

/** The colour tokens @supatype/ui's parts read, taken from the classes it ships. */
const UI_TOKENS = [...new Set([...readFileSync(join(ROOT, "packages/ui/src/tokens.ts"), "utf8").matchAll(/var\(--st-([a-z-]+)/g)].map((found) => found[1] ?? ""))]

/** What a builder's design choice writes, and what every template draws with. */
const COMMON = ["background", "foreground", "card", "muted", "muted-foreground", "accent", "border", "primary", "primary-hover", "primary-foreground", "primary-text", "ring", "destructive-text"]
const SHAPE = ["font-sans", "radius", "space"]

/** Text and what it is drawn on: each needs 4.5:1. */
const PAIRS: [string, string[]][] = [
  ["foreground", ["background", "card", "popover", "accent", "muted", "table-head", "background-hover"]],
  ["muted-foreground", ["background", "card", "popover", "muted", "table-head"]],
  ["subtle-foreground", ["background", "card", "popover"]],
  ["secondary-foreground", ["secondary", "background", "card"]],
  ["placeholder", ["background", "card"]],
  ["primary-foreground", ["primary", "primary-hover"]],
  ["primary-text", ["background", "card"]],
  ["destructive-foreground", ["destructive", "destructive-hover"]],
  ["destructive-text", ["background", "card"]],
  ...["success", "warning", "danger", "purple", "info"].map((name): [string, string[]] => [`${name}-foreground`, [name]]),
]

type Theme = Map<string, string>

function declarations(block: string): Theme {
  return new Map([...block.matchAll(/["']?--st-([a-z-]+)["']?\s*:\s*([^;\n]+?)[;,]?\s*$/gm)].map((found) => [found[1] ?? "", (found[2] ?? "").replace(/^"|"$/g, "")]))
}

/** The light and dark declarations: CSS splits them at the colour scheme query, TypeScript at `dark`. */
function themeOf(template: string): Record<(typeof MODES)[number], Theme> {
  const source = readFileSync(join(TEMPLATES, template, THEME_FILES[template] ?? ""), "utf8")
  const [light = "", dark = ""] = source.split(template === "mobile" ? /\bdark\s*:\s*\{/ : /@media \(prefers-color-scheme: dark\)/)
  return { light: declarations(light), dark: declarations(dark) }
}

function channels(hex: string): number[] {
  const digits = /^#([0-9a-f]{6})$/i.exec(hex)?.[1]
  if (digits === undefined) throw new Error(`${hex} is not a six-digit colour`)
  return [0, 2, 4].map((at) => Number.parseInt(digits.slice(at, at + 2), 16) / 255)
}

function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = channels(hex).map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

function contrast(one: string, other: string): number {
  const [high = 0, low = 0] = [luminance(one), luminance(other)].sort((a, b) => b - a)
  return (high + 0.05) / (low + 0.05)
}

/** The hue of a colour in degrees, or null for a grey. */
function hue(hex: string): number | null {
  const [red = 0, green = 0, blue = 0] = channels(hex)
  const max = Math.max(red, green, blue)
  const spread = max - Math.min(red, green, blue)
  if (spread < 0.1) return null
  const sixth = max === red ? (green - blue) / spread : max === green ? (blue - red) / spread + 2 : (red - green) / spread + 4
  return (sixth * 60 + 360) % 360
}

describe.each(Object.keys(THEME_FILES))("theme of %s", (template) => {
  const required = [...(template === "web-app" ? UI_TOKENS : COMMON), ...SHAPE]

  it.each(MODES)("sets every token in %s mode", (mode) => {
    const theme = themeOf(template)[mode]
    const wanted = mode === "light" ? required : required.filter((name) => !SHAPE.includes(name))
    expect(wanted.filter((name) => !theme.has(name))).toEqual([])
  })

  it.each(MODES)("has readable text in %s mode", (mode) => {
    const theme = themeOf(template)[mode]
    const poor = PAIRS.flatMap(([text, grounds]) =>
      grounds.flatMap((ground) => {
        const [over, under] = [theme.get(text), theme.get(ground)]
        if (over === undefined || under === undefined) return []
        const ratio = contrast(over, under)
        return ratio >= 4.5 ? [] : [`${text} on ${ground}: ${ratio.toFixed(2)}`]
      }),
    )
    expect(theme.size).toBeGreaterThan(0)
    expect(poor).toEqual([])
  })

  it.each(MODES)("is not purple in %s mode", (mode) => {
    const primary = hue(themeOf(template)[mode].get("primary") ?? "")
    expect(primary === null || primary < 230 || primary > 340).toBe(true)
  })
})

const RAW_COLOUR = new RegExp(
  [
    String.raw`(?<![&\w])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b`,
    String.raw`\b(?:rgba?|hsla?|oklch|oklab|lch)\(`,
    String.raw`\b(?:bg|text|border|ring|from|via|to|fill|stroke|accent|outline|divide|decoration|shadow)-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}|white|black)\b`,
    String.raw`(?:color|background|Color)["']?\s*:\s*["']?(?:white|black|red|green|blue|gr[ae]y)\b`,
  ].join("|"),
  "g",
)

const sources = (folder: string): string[] =>
  files(folder, /\.(tsx?|css|astro|html|json|m?js)$/).filter((path) => !/[\\/]generated[\\/]|package-lock\.json$/.test(path))

describe.each(Object.keys(THEME_FILES))("colours of %s", (template) => {
  const folder = join(TEMPLATES, template)

  it("are only in the theme file", () => {
    const theme = join(folder, THEME_FILES[template] ?? "")
    const raw = sources(folder)
      .filter((path) => path !== theme)
      .flatMap((path) => (readFileSync(path, "utf8").match(RAW_COLOUR) ?? []).map((hit) => `${path.slice(folder.length + 1)}: ${hit}`))
    expect(raw).toEqual([])
  })
})

describe("web-app controls", () => {
  it("are the shared parts, not one-off buttons or fields", () => {
    const own = sources(join(TEMPLATES, "web-app", "src")).filter((path) => !/[\\/]components[\\/]ui[\\/]/.test(path))
    const oneOff = own.filter((path) => /<(button|input|select|textarea)\b/.test(readFileSync(path, "utf8")))
    expect(oneOff).toEqual([])
  })
})

describe("web-app parts that @supatype/ui lacks", () => {
  const src = join(TEMPLATES, "web-app", "src")

  it.each(["tabs", "dropdown-menu", "toaster", "date-picker"])("has %s, and the app uses it", (part) => {
    expect(statSync(join(src, "components", "ui", `${part}.tsx`)).isFile()).toBe(true)
    const users = sources(src).filter((path) => readFileSync(path, "utf8").includes(`/ui/${part}"`))
    expect(users.length).toBeGreaterThan(0)
  })

  it("keeps the licence notice of the parts it copied", () => {
    expect(readFileSync(join(src, "components", "ui", "LICENSE-shadcn-ui"), "utf8")).toContain("Copyright (c) 2023 shadcn")
  })
})
