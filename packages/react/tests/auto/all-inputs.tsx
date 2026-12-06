import React from "react"
import type { ModelDetailsDocument } from "@supatype/common/model-details"
import { InputForWidget } from "../../src/auto/inputs/FieldInput.js"
import type { FieldInputProps } from "../../src/auto/inputs/contract.js"
import { testField, testModel, testModels, type Answer } from "./support.js"

/**
 * Every input, drawn once with a value that makes it draw its parts: the table the suites that go
 * through all of them (swapped parts, class names, narrow access) share.
 */

export interface InputCase {
  /** The input's component name. */
  name: string
  props: Omit<FieldInputProps, "onChange" | "readOnly">
  /** The parts it draws at rest, once its editor (if it has one) has loaded. */
  parts: string[]
  /** True when the input loads an editor on first use, which a test waits for. */
  editor?: "codemirror" | "lexical"
  models?: ModelDetailsDocument
}

const OWNER = testField({ name: "posts", label: "Posts", widget: "multirelation", options: { target: "post", cardinality: "hasMany" } })
const AUTHOR = testModel({ name: "Author", tableName: "author", fields: [OWNER] })
const POST = testModel({
  name: "Post",
  tableName: "post",
  fields: [testField({ name: "author_id", widget: "relation", options: { target: "author", cardinality: "belongsTo", foreignKey: "author_id" } })],
})
const THINGS = testModels(testModel({ name: "thing", tableName: "things", primaryKey: ["code"] }))

const field = (name: string, widget: FieldInputProps["config"]["widget"], rest: Partial<FieldInputProps["config"]> = {}): FieldInputProps["config"] =>
  testField({ name, label: name, widget, ...rest })

export const INPUT_CASES: InputCase[] = [
  { name: "TextInput", props: { config: field("title", "text"), value: "Hello" }, parts: ["Input"] },
  { name: "TextInput (long text)", props: { config: field("body", "textarea"), value: "Hello" }, parts: ["Textarea"] },
  { name: "BooleanInput", props: { config: field("featured", "boolean"), value: true }, parts: ["Switch"] },
  { name: "NumberInput", props: { config: field("count", "number"), value: 3 }, parts: ["Input"] },
  { name: "DateInput", props: { config: field("day", "date"), value: "2026-01-02" }, parts: ["Input"] },
  { name: "SelectInput", props: { config: field("kind", "select", { options: { values: ["a", "b"] } }), value: "a" }, parts: ["Select"] },
  { name: "ColorInput", props: { config: field("tint", "color"), value: "#ff0000" }, parts: ["Input"] },
  { name: "CurrencyInput", props: { config: field("price", "currency"), value: 12.5 }, parts: ["Input"] },
  { name: "SlugInput", props: { config: field("slug", "slug"), value: "hello", record: { title: "Hello" } }, parts: ["Input", "IconButton"] },
  { name: "DurationInput", props: { config: field("length", "duration"), value: "PT1H" }, parts: ["Input"] },
  { name: "GeoPointInput", props: { config: field("place", "geopoint"), value: { lat: 1, lng: 2 } }, parts: ["Input"] },
  { name: "DerivedTextInput", props: { config: field("summary", "derivedText", { options: { sources: ["title"] } }), value: "x", record: { title: "T" } }, parts: ["Input", "IconButton"] },
  { name: "PublishInput", props: { config: field("status", "publish"), value: "draft" }, parts: ["Badge", "Button"] },
  { name: "ButtonInput", props: { config: field("cta", "button"), value: { label: "Book", href: "/book" } }, parts: ["DisclosureButton"] },
  { name: "JsonInput", props: { config: field("data", "json"), value: { a: 1 } }, parts: ["FieldFrame"], editor: "codemirror" },
  { name: "XmlInput", props: { config: field("markup", "xml"), value: "<a/>" }, parts: ["FieldFrame"], editor: "codemirror" },
  { name: "CodeInput", props: { config: field("snippet", "code"), value: { lang: "sql", source: "select 1" } }, parts: ["FieldFrame"], editor: "codemirror" },
  { name: "RichTextInput", props: { config: field("abstract", "richtext"), value: null }, parts: ["Card", "IconButton"], editor: "lexical" },
  { name: "FileFieldInput", props: { config: field("doc", "file", { options: { bucket: "files" } }), value: null }, parts: ["Button", "FileInput"] },
  { name: "ImageInput", props: { config: field("cover", "image", { options: { bucket: "images" } }), value: null }, parts: ["DropZone", "Button", "FileInput"] },
  { name: "RelationInput", props: { config: field("thing", "relation", { options: { target: "things", displayField: "name" } }), value: null }, parts: ["FieldFrame"], models: THINGS },
  { name: "HasManyInput", props: { config: OWNER, value: undefined, record: { id: "a1" } }, parts: ["Avatar", "IconButton"], models: testModels(AUTHOR, POST) },
  { name: "BlocksInput", props: { config: field("body", "blocks", { options: { blockTypes: [{ name: "hero", label: "Hero", fields: [] }] } }), value: [{ type: "hero", data: {} }] }, parts: ["Card", "Button", "IconButton"] },
]

/** A drawn input, as the suites mount it. */
export function elementOfCase(c: InputCase, over: Partial<FieldInputProps> = {}): React.ReactElement {
  return <InputForWidget {...c.props} readOnly={false} onChange={() => undefined} {...over} />
}

/** The record the has-many and relation inputs read, whoever may read it. */
export const rows: Answer = ({ url }) => {
  if (url.pathname.endsWith("/rest/v1/things")) return Response.json([{ code: "t1", name: "thing 1" }])
  if (url.pathname.endsWith("/rest/v1/post")) return Response.json([{ id: "p1", title: "Welcome" }])
  return null
}

/** What an editor's input draws once it has loaded: the element that tells the test to go on. */
export function editorReady(container: HTMLElement, c: InputCase): boolean {
  if (c.editor === "codemirror") return container.querySelector(".cm-editor") !== null
  if (c.editor === "lexical") return container.querySelector("[contenteditable]") !== null
  return true
}
