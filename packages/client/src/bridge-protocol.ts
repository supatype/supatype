import { isArrayOf, isBoolean, isJsonObject, isNumber, isOneOf, isShape, isString, nullable, optional, type Guard } from "./json.js"

/**
 * The bridge protocol: every message Studio and a framed preview page exchange. One copy, so the
 * sender and the receivers cannot drift apart without either side noticing.
 *
 * Every message is `{ type: "supatype:<name>", v: 1, ...payload }`. `type` keeps the lower-case
 * style `supatype:live-preview` shipped with, so pages already deployed keep working; `v` lets a
 * later change be negotiated. A block is addressed by a path of steps from the field, one per level,
 * at most three deep. Each step names the blocks field its list lives in and the block's index in it:
 * `[{ field: "sections", index: 2 }, { field: "cells", index: 0 }]` is block 0 of the `cells` field of
 * block 2 of `sections`. A block type with two blocks fields is told apart by the name, not by guessing.
 *
 * A block inside a rich text document has no list index, so its step is `{ field, node }`: `node` is
 * the index of the block node among the document root's children. `[{ field: "body", node: 3 }]` is the
 * block at root child 3 of the rich text field `body`. That step can only start a path, since nothing
 * a rich text block holds is itself a rich text document level.
 */

/** The protocol version every message carries. */
export const BRIDGE_VERSION = 1

/** The deepest block path a message may carry. */
export const MAX_BLOCK_PATH_DEPTH = 3

/** What a page can do, as it tells Studio in `ready`. */
export const BRIDGE_FEATURES = ["live", "blocks", "fields", "text", "richtext"] as const
export type BridgeFeature = (typeof BRIDGE_FEATURES)[number]

/** One level of a block path: the blocks field the list lives in, and the block's index in that list. */
export interface IndexStep {
  field: string
  index: number
}

/** A block in a rich text document: the rich text field, and the block node's index among the document root's children. */
export interface NodeStep {
  field: string
  node: number
}

/** One level of a block path: a block in a blocks list, or a block node in a rich text document. */
export type BlockStep = IndexStep | NodeStep

/** True when `step` addresses a block node in a rich text document. */
export function isNodeStep(step: BlockStep): step is NodeStep {
  return "node" in step
}

/** Where `step` sits among its siblings: its list index, or its node index among the document's children. */
export function stepIndex(step: BlockStep): number {
  return isNodeStep(step) ? step.node : step.index
}

/** `step` moved to `index` among the same siblings, keeping its kind. */
function stepAt(step: BlockStep, index: number): BlockStep {
  return isNodeStep(step) ? { field: step.field, node: index } : { field: step.field, index }
}

/**
 * Path to a block: one step per level of nesting. The first step's `field` is the model's own blocks
 * field, the same as the `field` of the message that carries the path.
 */
export type BlockPath = BlockStep[]

/** The path to block `index` of the model's `field`, then through each nested step. */
export function blockPathOf(field: string, index: number, ...nested: BlockStep[]): BlockPath {
  return [{ field, index }, ...nested]
}

/** The index of the block `path` ends at within its list; 0 for an empty path. */
export function lastIndex(path: readonly BlockStep[]): number {
  const last = path[path.length - 1]
  return last === undefined ? 0 : stepIndex(last)
}

/** One string for a path, equal for equal paths: for comparing paths and for keying on them. */
export function pathKey(path: readonly BlockStep[]): string {
  return path.map((step) => (isNodeStep(step) ? `${step.field}#${step.node}` : `${step.field}:${step.index}`)).join("/")
}

/** `path` with its last step moved to `index` of the same list: where a sibling of that block sits. */
export function siblingPath(path: BlockPath, index: number): BlockPath {
  const last = path[path.length - 1]
  return last === undefined ? path : [...path.slice(0, -1), stepAt(last, index)]
}

/** Studio to page: the model being edited, its unsaved values, and the language being edited. */
export interface LivePreviewMessage {
  type: "supatype:live-preview"
  v: typeof BRIDGE_VERSION
  model: string
  data: Record<string, unknown>
  /** The language Studio is editing in. Absent from messages sent by an older Studio. */
  locale?: string
  defaultLocale?: string
}

/** Studio to page: the editing language changed. */
export interface LocaleMessage {
  type: "supatype:locale"
  v: typeof BRIDGE_VERSION
  locale: string
  defaultLocale: string
}

/**
 * Studio to page: links the page may show a private image from while it is being edited. `urls` maps
 * an image's stored address (what the saved value holds) to a signed link that lasts an hour. Studio
 * renews them while the frame is open and never saves them.
 */
export interface AssetUrlsMessage {
  type: "supatype:asset-urls"
  v: typeof BRIDGE_VERSION
  urls: Record<string, string>
}

/** Page to Studio: the page has loaded and wants the current values. */
export interface ReadyMessage {
  type: "supatype:ready"
  v: typeof BRIDGE_VERSION
  features: BridgeFeature[]
  /**
   * The page marks records and can offer them to be edited. A field of its own, not a feature: an
   * older Studio refuses a whole `ready` that names a feature it does not know.
   */
  records?: boolean
}

/** A record as a page marks it: the model's name or table, and the record's id. A global has no id. */
export interface RecordRef {
  model: string
  id?: string
}

/**
 * Studio to page: turn on-page editing chrome on or off. With `record`, only that record's marked
 * elements are edited and the rest of the page goes on working.
 */
export interface EditMessage {
  type: "supatype:edit"
  v: typeof BRIDGE_VERSION
  on: boolean
  record?: RecordRef
}

/** Studio to page: outline each marked record under the pointer, and offer to edit it. */
export interface BrowseMessage {
  type: "supatype:browse"
  v: typeof BRIDGE_VERSION
  on: boolean
  /** How large the page is drawn, where that is not 1: a page drawn at half its size gets a pencil twice as large. */
  scale?: number
}

/** Page to Studio: the person picked a marked record, on one of its fields when `field` is given. */
export interface RecordOpenMessage {
  type: "supatype:record-open"
  v: typeof BRIDGE_VERSION
  record: RecordRef
  field?: string
}

/** Studio to page: the record was saved, so what the page read of it is out of date. */
export interface RecordSavedMessage {
  type: "supatype:record-saved"
  v: typeof BRIDGE_VERSION
  record: RecordRef
  fields: string[]
}

/** Studio to page: the block selected in Studio's panel, or null for none. */
export interface SelectMessage {
  type: "supatype:select"
  v: typeof BRIDGE_VERSION
  field: string
  path: BlockPath | null
}

/** Page to Studio: the editor clicked a block. */
export interface BlockSelectMessage {
  type: "supatype:block-select"
  v: typeof BRIDGE_VERSION
  field: string
  path: BlockPath
}

/** Page to Studio: the editor clicked the page outside every block, so no block is selected. */
export interface BlockDeselectMessage {
  type: "supatype:block-deselect"
  v: typeof BRIDGE_VERSION
}

/** Page to Studio: the editor dragged a block to a new position. */
export interface BlockMoveMessage {
  type: "supatype:block-move"
  v: typeof BRIDGE_VERSION
  field: string
  from: BlockPath
  to: BlockPath
}

/** Page to Studio: duplicate the block at `path`. */
export interface BlockDuplicateMessage {
  type: "supatype:block-duplicate"
  v: typeof BRIDGE_VERSION
  field: string
  path: BlockPath
}

/** Page to Studio: delete the block at `path`. */
export interface BlockDeleteMessage {
  type: "supatype:block-delete"
  v: typeof BRIDGE_VERSION
  field: string
  path: BlockPath
}

/** Page to Studio: add a block at the insert position `at`. */
export interface BlockAddMessage {
  type: "supatype:block-add"
  v: typeof BRIDGE_VERSION
  field: string
  at: BlockPath
}

/** Page to Studio: focus a field, or a part of one (reserved for inline field editing). */
export interface FieldFocusMessage {
  type: "supatype:field-focus"
  v: typeof BRIDGE_VERSION
  field: string
  path?: BlockPath
  sub?: string
}

/**
 * Page to Studio: the person typed into a marked field. `field` is the model field, `path` the block
 * when the field lives in a block, `sub` the block's own field name. `value` is the new value: a string
 * for plain text, a JSON object (a saved Lexical document) for rich text.
 */
export interface FieldInputMessage {
  type: "supatype:field-input"
  v: typeof BRIDGE_VERSION
  field: string
  path?: BlockPath
  sub?: string
  value: string | Record<string, unknown>
}

/**
 * Page to Studio: the person pressed a plus at insert position `at`. `x` and `y` are viewport pixels in
 * the page's frame, so Studio can open its block picker there. With `default: true` (the line that
 * ends a block list) Studio adds the list's default text block, the first type that is exactly one
 * rich text field, and opens the picker only when the list has none. A Studio that predates the
 * option ignores it and opens the picker.
 */
export interface InsertAtMessage {
  type: "supatype:insert-at"
  v: typeof BRIDGE_VERSION
  field: string
  at: BlockPath
  x: number
  y: number
  default?: boolean
}

export type BridgeMessage =
  | LivePreviewMessage
  | LocaleMessage
  | AssetUrlsMessage
  | ReadyMessage
  | EditMessage
  | BrowseMessage
  | RecordOpenMessage
  | RecordSavedMessage
  | SelectMessage
  | BlockSelectMessage
  | BlockDeselectMessage
  | BlockMoveMessage
  | BlockDuplicateMessage
  | BlockDeleteMessage
  | BlockAddMessage
  | FieldFocusMessage
  | FieldInputMessage
  | InsertAtMessage

/** The language Studio is editing in, and the one a missing translation falls back to. */
export interface BridgeLocale {
  locale: string
  defaultLocale: string
}

const LIVE_PREVIEW_MESSAGE = "supatype:live-preview"

/** The message Studio posts for `model`'s unsaved `data`, with the editing language when known. */
export function livePreviewMessage(
  model: string,
  data: Record<string, unknown>,
  locale?: BridgeLocale,
): LivePreviewMessage {
  return { type: LIVE_PREVIEW_MESSAGE, v: BRIDGE_VERSION, model, data, ...locale }
}

export function assetUrlsMessage(urls: Record<string, string>): AssetUrlsMessage {
  return { type: "supatype:asset-urls", v: BRIDGE_VERSION, urls }
}

export function localeMessage(locale: string, defaultLocale: string): LocaleMessage {
  return { type: "supatype:locale", v: BRIDGE_VERSION, locale, defaultLocale }
}

export function readyMessage(features: readonly BridgeFeature[] = ["live"], options: { records?: boolean } = {}): ReadyMessage {
  return { type: "supatype:ready", v: BRIDGE_VERSION, features: [...features], ...options }
}

export function editMessage(on: boolean, record?: RecordRef): EditMessage {
  return { type: "supatype:edit", v: BRIDGE_VERSION, on, ...(record !== undefined && { record }) }
}

export function browseMessage(on: boolean, scale = 1): BrowseMessage {
  return { type: "supatype:browse", v: BRIDGE_VERSION, on, ...(scale !== 1 && { scale }) }
}

export function recordOpenMessage(record: RecordRef, field?: string): RecordOpenMessage {
  return { type: "supatype:record-open", v: BRIDGE_VERSION, record, ...(field !== undefined && { field }) }
}

export function recordSavedMessage(record: RecordRef, fields: readonly string[]): RecordSavedMessage {
  return { type: "supatype:record-saved", v: BRIDGE_VERSION, record, fields: [...fields] }
}

/** One string for a record, equal for equal records. */
export function recordKey({ model, id }: RecordRef): string {
  return JSON.stringify([model, id ?? null])
}

export function selectMessage(field: string, path: BlockPath | null): SelectMessage {
  return { type: "supatype:select", v: BRIDGE_VERSION, field, path }
}

export function blockSelectMessage(field: string, path: BlockPath): BlockSelectMessage {
  return { type: "supatype:block-select", v: BRIDGE_VERSION, field, path }
}

export function blockDeselectMessage(): BlockDeselectMessage {
  return { type: "supatype:block-deselect", v: BRIDGE_VERSION }
}

export function blockMoveMessage(field: string, from: BlockPath, to: BlockPath): BlockMoveMessage {
  return { type: "supatype:block-move", v: BRIDGE_VERSION, field, from, to }
}

export function blockDuplicateMessage(field: string, path: BlockPath): BlockDuplicateMessage {
  return { type: "supatype:block-duplicate", v: BRIDGE_VERSION, field, path }
}

export function blockDeleteMessage(field: string, path: BlockPath): BlockDeleteMessage {
  return { type: "supatype:block-delete", v: BRIDGE_VERSION, field, path }
}

export function blockAddMessage(field: string, at: BlockPath): BlockAddMessage {
  return { type: "supatype:block-add", v: BRIDGE_VERSION, field, at }
}

export function fieldFocusMessage(field: string, target: { path?: BlockPath; sub?: string } = {}): FieldFocusMessage {
  const { path, sub } = target
  return {
    type: "supatype:field-focus",
    v: BRIDGE_VERSION,
    field,
    ...(path !== undefined && { path }),
    ...(sub !== undefined && { sub }),
  }
}

export function fieldInputMessage(
  field: string,
  value: string | Record<string, unknown>,
  target: { path?: BlockPath; sub?: string } = {},
): FieldInputMessage {
  const { path, sub } = target
  return {
    type: "supatype:field-input",
    v: BRIDGE_VERSION,
    field,
    ...(path !== undefined && { path }),
    ...(sub !== undefined && { sub }),
    value,
  }
}

export function insertAtMessage(
  field: string,
  at: BlockPath,
  x: number,
  y: number,
  options: { default?: boolean } = {},
): InsertAtMessage {
  return { type: "supatype:insert-at", v: BRIDGE_VERSION, field, at, x, y, ...options }
}

function isIndex(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}

const isName: Guard<string> = (value): value is string => isString(value) && value !== ""

const isIndexStep: Guard<IndexStep> = isShape({ field: isName, index: isIndex })
const isNodeStepShape: Guard<NodeStep> = isShape({ field: isName, node: isIndex })
const isBlockStep: Guard<BlockStep> = (value): value is BlockStep => isIndexStep(value) || isNodeStepShape(value)

/**
 * One to three steps, each naming a field and a non-negative index. At most one is a node step, and
 * it is the first (a block in a rich text field's document, with blocks of its own below it) or the
 * last (a block in the document of a rich text field that sits inside a block), never in between.
 */
const isBlockPath: Guard<BlockPath> = (value): value is BlockPath =>
  isArrayOf(isBlockStep)(value) &&
  value.length >= 1 &&
  value.length <= MAX_BLOCK_PATH_DEPTH &&
  nodeStepsAreEnds(value)

/** True when no step of `path` but the first or the last is a node step, and only one is. */
function nodeStepsAreEnds(path: BlockPath): boolean {
  const nodes = path.filter(isNodeStep).length
  const edge = isNodeStep(path[0] ?? { field: "", index: 0 }) || isNodeStep(path[path.length - 1] ?? { field: "", index: 0 })
  return nodes === 0 || (nodes === 1 && edge)
}

/** A finite number: a pixel coordinate that is not NaN or infinite. */
const isCoordinate: Guard<number> = (value): value is number => isNumber(value) && Number.isFinite(value)
const isScale: Guard<number> = (value): value is number => isCoordinate(value) && value > 0

/** A field's new value: plain text, or a saved rich text document. */
const isInputValue: Guard<string | Record<string, unknown>> = (value): value is string | Record<string, unknown> =>
  isString(value) || isJsonObject(value)

const isVersion = isOneOf([BRIDGE_VERSION])
const isRecordRef: Guard<RecordRef> = isShape({ model: isName, id: optional(isName) })

/** An object whose every value is a string. */
const isStringMap: Guard<Record<string, string>> = (value): value is Record<string, string> =>
  isJsonObject(value) && Object.values(value).every(isString)

/** The guard for each message type: the one place that says what a valid message looks like. */
const GUARDS: Record<BridgeMessage["type"], Guard<BridgeMessage>> = {
  "supatype:live-preview": isShape({
    type: isOneOf([LIVE_PREVIEW_MESSAGE]),
    v: isVersion,
    model: isName,
    data: isJsonObject,
    locale: optional(isName),
    defaultLocale: optional(isName),
  }),
  "supatype:asset-urls": isShape({ type: isOneOf(["supatype:asset-urls"]), v: isVersion, urls: isStringMap }),
  "supatype:locale": isShape({ type: isOneOf(["supatype:locale"]), v: isVersion, locale: isName, defaultLocale: isName }),
  "supatype:ready": isShape({
    type: isOneOf(["supatype:ready"]),
    v: isVersion,
    features: isArrayOf(isOneOf(BRIDGE_FEATURES)),
    records: optional(isBoolean),
  }),
  "supatype:edit": isShape({
    type: isOneOf(["supatype:edit"]),
    v: isVersion,
    on: isBoolean,
    record: optional(isRecordRef),
  }),
  "supatype:browse": isShape({ type: isOneOf(["supatype:browse"]), v: isVersion, on: isBoolean, scale: optional(isScale) }),
  "supatype:record-open": isShape({ type: isOneOf(["supatype:record-open"]), v: isVersion, record: isRecordRef, field: optional(isName) }),
  "supatype:record-saved": isShape({ type: isOneOf(["supatype:record-saved"]), v: isVersion, record: isRecordRef, fields: isArrayOf(isName) }),
  "supatype:select": isShape({
    type: isOneOf(["supatype:select"]),
    v: isVersion,
    field: isName,
    path: nullable(isBlockPath),
  }),
  "supatype:block-select": isShape({ type: isOneOf(["supatype:block-select"]), v: isVersion, field: isName, path: isBlockPath }),
  "supatype:block-deselect": isShape({ type: isOneOf(["supatype:block-deselect"]), v: isVersion }),
  "supatype:block-move": isShape({
    type: isOneOf(["supatype:block-move"]),
    v: isVersion,
    field: isName,
    from: isBlockPath,
    to: isBlockPath,
  }),
  "supatype:block-duplicate": isShape({ type: isOneOf(["supatype:block-duplicate"]), v: isVersion, field: isName, path: isBlockPath }),
  "supatype:block-delete": isShape({ type: isOneOf(["supatype:block-delete"]), v: isVersion, field: isName, path: isBlockPath }),
  "supatype:block-add": isShape({ type: isOneOf(["supatype:block-add"]), v: isVersion, field: isName, at: isBlockPath }),
  "supatype:field-focus": isShape({
    type: isOneOf(["supatype:field-focus"]),
    v: isVersion,
    field: isName,
    path: optional(isBlockPath),
    sub: optional(isName),
  }),
  "supatype:field-input": isShape({
    type: isOneOf(["supatype:field-input"]),
    v: isVersion,
    field: isName,
    path: optional(isBlockPath),
    sub: optional(isName),
    value: isInputValue,
  }),
  "supatype:insert-at": isShape({
    type: isOneOf(["supatype:insert-at"]),
    v: isVersion,
    field: isName,
    at: isBlockPath,
    x: isCoordinate,
    y: isCoordinate,
    default: optional(isBoolean),
  }),
}

function isMessageType(value: unknown): value is BridgeMessage["type"] {
  return typeof value === "string" && Object.hasOwn(GUARDS, value)
}

/** The paths a message carries, for checking them against its `field`. */
function pathsOf(message: BridgeMessage): BlockPath[] {
  switch (message.type) {
    case "supatype:select":
      return message.path === null ? [] : [message.path]
    case "supatype:block-select":
    case "supatype:block-duplicate":
    case "supatype:block-delete":
      return [message.path]
    case "supatype:block-move":
      return [message.from, message.to]
    case "supatype:block-add":
    case "supatype:insert-at":
      return [message.at]
    case "supatype:field-focus":
    case "supatype:field-input":
      return message.path === undefined ? [] : [message.path]
    default:
      return []
  }
}

/** True when every path in `message` starts in the message's own `field`. */
function pathsStartInField(message: BridgeMessage): boolean {
  return pathsOf(message).every((path) => "field" in message && path[0]?.field === message.field)
}

/** The message `value` is, when every field of it is valid; null for anything else. */
export function parseBridgeMessage(value: unknown): BridgeMessage | null {
  if (!isJsonObject(value) || !isMessageType(value["type"])) return null
  const guard = GUARDS[value["type"]]
  return guard(value) && pathsStartInField(value) ? value : null
}

/**
 * The model, data and language a live preview message carries, when it is one at all.
 *
 * Lenient on purpose: an older Studio sends no `v` and no locale, and a page already deployed must
 * keep working with it. The fields are `unknown` for the caller to narrow, as before.
 */
export function previewMessageOf(
  value: unknown,
): { model: unknown; data: unknown; locale: string | null; defaultLocale: string | null } | null {
  if (!isJsonObject(value) || value["type"] !== LIVE_PREVIEW_MESSAGE) return null
  const { locale, defaultLocale } = value
  return {
    model: value["model"],
    data: value["data"],
    locale: isName(locale) ? locale : null,
    defaultLocale: isName(defaultLocale) ? defaultLocale : null,
  }
}

/** The origin `url` loads from, resolved against `base` when given; null when it names none. */
export function originOf(url: string, base?: string): string | null {
  try {
    const { origin } = new URL(url, base)
    return origin === "null" ? null : origin
  } catch {
    return null
  }
}

/** Where Supatype Cloud serves Studio, for every project on the managed domain. */
export const CLOUD_STUDIO_ORIGIN = "https://studio.supatype.com"

const CLOUD_PROJECT_DOMAIN = ".supatype.io"

/** True when `clientUrl` is a Cloud project (`<ref>.supatype.io`), whose Studio is not at the client's own origin. */
export function isCloudProjectUrl(clientUrl: string): boolean {
  try {
    const { hostname, protocol } = new URL(clientUrl)
    return protocol === "https:" && hostname.endsWith(CLOUD_PROJECT_DOMAIN)
  } catch {
    return false
  }
}

/**
 * The data attributes a page marks its editable content with, which the page-side bridge reads.
 * `blocks` goes on the container of a block field, `block` on each rendered block (its index in
 * that container, so a container inside a block gives a multi-level path), `blockOf` optionally names
 * the field on a block that has no marked container, `blockType` labels a block, and `field` marks a plain field.
 * `node` goes on a block rendered inside a rich text document, holding the block node's index among
 * the document root's children; the block's rich text field is named by the nearest `field` marker.
 * `model` and `record` go together on the element that shows one record: the model's name and the
 * record's id. A global has `model` alone. Fields and blocks inside belong to that record.
 */
export const MARKER_ATTRIBUTES = {
  blocks: "data-supatype-blocks",
  block: "data-supatype-block",
  blockOf: "data-supatype-block-of",
  blockType: "data-supatype-block-type",
  node: "data-supatype-node",
  field: "data-supatype-field",
  model: "data-supatype-model",
  record: "data-supatype-record",
} as const
