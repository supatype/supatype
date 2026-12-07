// The two-line proof, run inside a project made by `supatype init`, with @supatype/react installed
// from the packed build. Renders <AutoTable model="post" /> and <AutoForm model="post" /> and
// nothing else, against the live stack, in jsdom: the rows are listed, a record is created through
// the form, and both the table already drawn and one drawn afterwards list it. `tests/integration/scripts/auto-parts-e2e.sh`
// copies this file into the project and runs it there, so its imports resolve from the project.
//
// Environment: SUPATYPE_URL (the gateway), ANON_KEY, and the titles of the rows already in `post`
// (SEEDED_TITLES, comma separated).
import { JSDOM } from "jsdom"

const dom = new JSDOM("<!doctype html><div id=root></div>", { url: "http://localhost/" })
for (const key of ["window", "document", "HTMLElement", "HTMLInputElement", "Node", "Event", "MouseEvent", "MutationObserver", "getComputedStyle"]) {
  Object.defineProperty(globalThis, key, { value: key === "window" ? dom.window : dom.window[key], configurable: true, writable: true })
}
Object.defineProperty(globalThis, "navigator", { value: dom.window.navigator, configurable: true })
globalThis.IS_REACT_ACT_ENVIRONMENT = true

// Everything that touches the page is imported after the globals above exist. React DOM reads
// whether there is a document once, when it is first imported, and without one it does not hear
// `input` events, so a field typed into would never reach the form.
const { createElement: h, act } = await import("react")
const { createRoot } = await import("react-dom/client")
const { createClient } = await import("@supatype/client")
const { SupatypeProvider } = await import("@supatype/react")
const { AutoForm, AutoTable } = await import("@supatype/react/auto")
const { models } = await import("./models.mjs")

const client = createClient({ url: required("SUPATYPE_URL"), anonKey: required("ANON_KEY") })
const seeded = required("SEEDED_TITLES").split(",")
const created = `Created by the form ${Date.now()}`

function required(name) {
  const value = process.env[name]
  if (value === undefined || value === "") throw new Error(`${name} is not set`)
  return value
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Polls inside act until `read` gives something other than null, or fails with `what`. */
async function waitFor(what, read, ms = 30_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const found = read()
    if (found !== null) return found
    await act(async () => { await sleep(200) })
  }
  throw new Error(`timed out waiting for ${what}. The page reads:\n${dom.window.document.body.textContent}`)
}

const text = () => dom.window.document.body.textContent ?? ""
const field = (name) => dom.window.document.getElementById(`field-${name}`)

function screen(withForm) {
  return h(SupatypeProvider, { client, models }, h(AutoTable, { model: "post" }), withForm ? h(AutoForm, { model: "post" }) : null)
}

async function mount(withForm) {
  const root = createRoot(dom.window.document.getElementById("root"))
  await act(async () => { root.render(screen(withForm)) })
  return root
}

async function typeInto(input, value) {
  const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")?.set
  if (setValue === undefined) throw new Error("jsdom's input has no value setter")
  await act(async () => {
    setValue.call(input, value)
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }))
  })
}

async function submitForm() {
  const button = [...dom.window.document.querySelectorAll("button[type=submit]")][0]
  if (button === undefined) throw new Error("the form has no submit button")
  await act(async () => { button.click() })
}

async function main() {
  const first = await mount(true)
  await waitFor("the seeded rows", () => (seeded.every((title) => text().includes(title)) ? true : null))
  console.log(`listed: ${seeded.join(", ")}`)

  await typeInto(await waitFor("the title input", () => field("title")), created)
  if (field("title")?.value !== created) throw new Error("the title box does not hold what was typed")
  await submitForm()
  // A saved new record resets the form and a refused one does not, so a timeout here means the
  // save was refused or never sent, and the message carries the page, refusal included.
  await waitFor("the form to reset after the save", () => (field("title")?.value === "" ? true : null))
  console.log("created through the form")
  // The table drawn beside the form lists the record without being told to: no live connection is set.
  await waitFor("the new row on the table already drawn", () => (text().includes(created) ? true : null))
  console.log("the table already drawn lists it")

  await act(async () => { first.unmount() })
  dom.window.document.body.innerHTML = "<div id=root></div>"
  const second = await mount(false)
  await waitFor("the new row on a table drawn afterwards", () => (text().includes(created) ? true : null))
  console.log("a table drawn afterwards lists it")
  await act(async () => { second.unmount() })
}

main().then(() => process.exit(0), (error) => { console.error(error); process.exit(1) })
