import React, { act as reactAct, type ReactElement } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeAll, beforeEach, vi, type Mock } from "vitest"
import { createClient, type AnyDatabase, type AnyClient, type Session } from "@supatype/client"
import type { ModelDetails, ModelDetailsDocument, ModelFieldDetails } from "@supatype/common/model-details"
import { SupatypeProvider } from "../../src/context.js"
import type { FieldInputProps } from "../../src/auto/inputs/contract.js"
import { AutoPartsProvider, type AutoParts } from "../../src/auto/parts.js"
import type { AutoEditors } from "../../src/auto/inputs/editors/context.js"
import { editorsSettled } from "../../src/auto/inputs/editors/lazy.js"
import { markedParts } from "./marked-parts.js"

/** Builders the input suites share, so a test states only what it is about. */

/** A signed-in session for `token` that stays valid for an hour and never schedules a refresh. */
function sessionFor(token: string): Session {
  return {
    accessToken: token,
    tokenType: "bearer",
    expiresIn: 3600,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
    refreshToken: "",
    user: { id: "test-user", appMetadata: {}, userMetadata: {}, createdAt: "", updatedAt: "" },
  }
}

export const API_URL = "http://localhost:8000"

/** A token shaped like the ones the auth server issues: the client sends one whose payload names no role as the anon key. */
function tokenFor(claims: Record<string, string>): string {
  const part = (value: object): string => btoa(JSON.stringify(value)).replaceAll("=", "").replaceAll("+", "-").replaceAll("/", "_")
  return `${part({ alg: "HS256", typ: "JWT" })}.${part(claims)}.signature`
}

/** The token the signed-in person in these tests carries. */
export const USER_TOKEN = tokenFor({ role: "authenticated", sub: "test-user" })

/** A real client for `API_URL`, signed in with `token` when one is given. Nothing is read or sent on creation. */
export function testClient(token: string | null = USER_TOKEN): AnyClient {
  return createClient<AnyDatabase>({
    url: API_URL,
    anonKey: "anon-key",
    retry: false,
    ...(token !== null && { initialSession: sessionFor(token) }),
    auth: { persistSession: false, detectSessionInUrl: false },
  })
}

/** A field with the defaults the generated file writes, plus whatever the test sets. */
export function testField(over: Partial<ModelFieldDetails> & Pick<ModelFieldDetails, "name">): ModelFieldDetails {
  return {
    label: over.name,
    widget: "text",
    required: false,
    readOnly: false,
    localized: false,
    showInList: false,
    filterable: false,
    sortable: false,
    ...over,
  }
}

/** A model named `Post` on table `posts` with a one-column key, plus whatever the test sets. */
export function testModel(over: Partial<ModelDetails> = {}): ModelDetails {
  return {
    name: "Post",
    tableName: "posts",
    label: "Post",
    labelPlural: "Posts",
    primaryKey: ["id"],
    listColumns: [],
    searchFields: [],
    defaultSort: null,
    singleton: false,
    primaryKeyTyped: false,
    fields: [],
    ...over,
  }
}

export function testModels(...models: ModelDetails[]): ModelDetailsDocument {
  return { version: 1, models }
}

/** A request an input sent: where, how, and as whom. */
export interface Sent {
  url: URL
  method: string
  authorization: string | null
  /** The JSON body that was sent, or null. */
  body: unknown
}

/** What a stubbed server answers to a request, or null to let the next rule try. */
export type Answer = (request: Sent, init?: RequestInit) => Response | Promise<Response> | null

/** The JSON body of a `fetch` call, or null when it sent none. */
function bodyOf(init: RequestInit | undefined): unknown {
  return typeof init?.body === "string" ? JSON.parse(init.body) : null
}

/** The headers of a `fetch` call as one lookup, whatever shape it was given in. */
function headerOf(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name)
}

/**
 * Replaces `fetch` with a server that records every request and answers it by the first rule that
 * takes it, else with an empty list. Restored after each test by `isolateEachTest`.
 */
export function stubServer(...rules: Answer[]): Sent[] {
  const sent: Sent[] = []
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const request = { url, method: init?.method ?? "GET", authorization: headerOf(init, "Authorization"), body: bodyOf(init) }
    sent.push(request)
    for (const rule of rules) {
      const answer = rule(request, init)
      if (answer !== null) return answer
    }
    return Response.json([])
  })
  return sent
}

/** A refusal in the words PostgREST and the storage server use for a person the rules do not allow. */
export function refusal(status = 403, message = "permission denied"): Response {
  return Response.json({ message, code: "42501", error: message }, { status })
}

/** The element `selector` finds, checked to be a `type`; throws naming what was there instead. */
export function elementOf<T extends Element>(root: ParentNode, selector: string, type: abstract new () => T): T {
  const el = root.querySelector(selector)
  if (!(el instanceof type)) {
    throw new Error(`expected ${type.name} at "${selector}", found ${el === null ? "nothing" : el.tagName}`)
  }
  return el
}

/** The button in `scope` whose text, or failing that whose aria-label, reads exactly `text`, or undefined. */
export function findButton(scope: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(scope.querySelectorAll("button")).find(
    (b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text,
  )
}

/** The button `findButton` finds; throws naming it when there is none. */
export function button(scope: ParentNode, text: string): HTMLButtonElement {
  const found = findButton(scope, text)
  if (!found) throw new Error(`no "${text}" button`)
  return found
}

export async function act(work: () => unknown): Promise<void> {
  await reactAct(async () => { await work() })
}

/** Moves the virtual clock on by `ms`, `turns` times, each inside act, so debounces and the requests they start land. */
export async function advance(ms = 0, turns = 3): Promise<void> {
  for (let i = 0; i < turns; i++) await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
}

/** Lets the requests in flight answer and the renders they cause land, on the virtual clock. */
export async function settle(turns = 4): Promise<void> {
  await advance(0, turns)
}

/** A view a test mounted: its own container on document.body and the root rendering into it. */
export interface Mounted {
  container: HTMLElement
  root: Root
}

const mounted: Mounted[] = []

/** Renders `ui` into a new container on document.body, through a root of its own. */
export async function mount(ui: ReactElement): Promise<Mounted> {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const container = document.createElement("div")
  document.body.appendChild(container)
  const view = { container, root: createRoot(container) }
  mounted.push(view)
  await act(() => { view.root.render(ui) })
  return view
}

/** Runs each of the file's tests on the virtual clock, and unmounts what it mounted and restores what it stubbed after. */
export function isolateEachTest(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  })
  afterEach(async () => {
    for (const view of mounted.splice(0)) {
      await reactAct(async () => { view.root.unmount() })
      view.container.remove()
    }
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })
}

/** `ui` mounted under a provider holding a signed-in client and the models, with the requests it sends. */
export async function mountSignedIn(ui: ReactElement, models: ModelDetailsDocument = testModels(), token: string | null = USER_TOKEN): Promise<Mounted> {
  const view = await mount(<SupatypeProvider client={testClient(token)} models={models}>{ui}</SupatypeProvider>)
  await settle()
  return view
}

export async function click(el: Element): Promise<void> {
  await act(() => { if (el instanceof HTMLElement) el.click() })
  await settle()
}

export async function key(el: Element, name: string): Promise<void> {
  await act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })) })
  await settle()
}

/** `text` typed into `input`, as React hears typing. */
export async function type(input: HTMLInputElement | HTMLTextAreaElement, text: string): Promise<void> {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set
  await act(() => { setter?.call(input, text); input.dispatchEvent(new Event("input", { bubbles: true })) })
}

/** `files` chosen in a hidden file input, as the browser's chooser reports them. */
export async function choose(input: HTMLInputElement, files: File[]): Promise<void> {
  Object.defineProperty(input, "files", { configurable: true, value: Object.assign([...files], { item: (i: number) => files[i] ?? null }) })
  await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })) })
  await settle()
}

export const field = (root: ParentNode, name: string): Element | null => root.querySelector(`#field-${name}`)

/** What `showInput` mounts around an input, and what it answers. */
export interface ShowOptions {
  /** The parts the input draws with; the real ones, each marked with `data-part`, when not given. */
  parts?: Partial<AutoParts>
  /** The optional editors passed to the provider; none when not given, which is what an app that does not switch them on gets. */
  editors?: AutoEditors
  models?: ModelDetailsDocument
  /** Who is signed in; null for nobody. */
  token?: string | null
  /** How the stubbed server answers; an empty list for anything no rule takes. */
  rules?: Answer[]
}

export interface Shown extends Mounted {
  sent: Sent[]
}

/** `ui` mounted as a signed-in person with the marked default parts, over a stubbed server, and the requests it sends. */
export async function showInput(ui: ReactElement, options: ShowOptions = {}): Promise<Shown> {
  const sent = stubServer(...(options.rules ?? []))
  const view = await mount(inProviders(ui, options))
  await settle()
  return { ...view, sent }
}

/** `ui` under the providers `showInput` mounts it in, for drawing it again with other props. */
export function inProviders(ui: ReactElement, options: ShowOptions = {}): ReactElement {
  return (
    <SupatypeProvider client={testClient(options.token)} models={options.models ?? testModels()}>
      <AutoPartsProvider parts={options.parts ?? markedParts} {...(options.editors !== undefined && { editors: options.editors })}>{ui}</AutoPartsProvider>
    </SupatypeProvider>
  )
}

/** Draws `ui` again in a view `showInput` mounted, as a form does when a value changes. */
export async function redraw(view: Mounted, ui: ReactElement, options: ShowOptions = {}): Promise<void> {
  await act(() => { view.root.render(inProviders(ui, options)) })
  await settle()
}

/** What an input hands the form, recorded. */
export type OnChange = Mock<(value: unknown) => void>

/** An input's props for `config`, with `value` and a spy for what it hands the form. */
export function inputProps(config: ModelFieldDetails, value: unknown = null, over: Partial<FieldInputProps> = {}): FieldInputProps & { onChange: OnChange } {
  return { config, value, readOnly: false, ...over, onChange: vi.fn<(value: unknown) => void>() }
}

/** The `data-part` an element carries, or null. */
export const partOf = (el: Element | null): string | null => el?.getAttribute("data-part") ?? null

/**
 * Readies jsdom and the editors for a file that draws inputs with the real CodeMirror and Lexical.
 *
 * jsdom measures nothing, and CodeMirror asks for text rectangles when it lays out, so it is given
 * none. Both editors are read here, once: the first read compiles a few hundred modules, which on a
 * busy machine takes longer than one test may.
 */
export function prepareEditors(): void {
  beforeAll(async () => {
    Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] })
    Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() })
    await Promise.all([import("../../src/auto/inputs/editors/code-editor.js"), import("../../src/auto/inputs/editors/rich-text-editor.js")])
  }, 120_000)
}

/** Waits for every editor an input started loading (CodeMirror, Lexical), and for the draw that follows. A load that fails settles too. */
export async function editorsLoaded(): Promise<void> {
  await act(async () => { await editorsSettled() })
}

/** `answer` with the masked-fields header a server sends for a table whose columns carry a read restriction. */
export function maskedBy(header: string, answer: Answer): Answer {
  const named = async (reply: Response): Promise<Response> => {
    const headers = new Headers(reply.headers)
    headers.set("X-Supatype-Masked-Fields", header)
    return new Response(await reply.text(), { status: reply.status, headers })
  }
  return (request, init) => {
    const reply = answer(request, init)
    return reply === null ? null : Promise.resolve(reply).then(named)
  }
}
