import React from "react"
import type { ModelFieldDetails } from "@supatype/common/model-details"
import { AutoForm, type AutoFormProps } from "../../src/auto/form/AutoForm.js"
import { mount, inProviders, settle, stubServer, testField, testModel, testModels, type Answer, type Mounted, type Sent } from "./support.js"
import { markedParts } from "./marked-parts.js"

/** What the suites for editable child rows share: an interface with fields and a detail, and a server that holds them. */

const field = (name: string, widget: ModelFieldDetails["widget"], over: Partial<ModelFieldDetails> = {}): ModelFieldDetails =>
  testField({ name, label: name[0]?.toUpperCase() + name.slice(1), widget, ...over })

export const INTERFACE = testModel({
  name: "Interface",
  tableName: "interface",
  label: "Interface",
  labelPlural: "Interfaces",
  fields: [
    field("id", "uuid"),
    field("name", "text", { required: true }),
    field("fields", "multirelation", { label: "Fields", options: { target: "interface_field", cardinality: "hasMany" } }),
    field("detail", "relation", { label: "Detail", options: { target: "interface_detail", cardinality: "hasOne" } }),
    field("notes", "multirelation", { label: "Notes", options: { target: "interface_note", cardinality: "hasMany" } }),
  ],
  children: [
    { field: "fields", kind: "hasMany", ops: ["create", "update", "delete"], max: 2 },
    { field: "detail", kind: "hasOne", ops: ["create", "update"], max: 1 },
  ],
  versions: { drafts: false, labels: "semver", include: ["fields"] },
})

const BACK = field("interface", "relation", { options: { target: "interface", cardinality: "belongsTo", foreignKey: "interface_id" }, required: true })

export const INTERFACE_FIELD = testModel({
  name: "InterfaceField",
  tableName: "interface_field",
  label: "Field",
  labelPlural: "Fields",
  fields: [field("id", "uuid"), BACK, field("name", "text", { required: true, validation: { maxLength: 5 } }), field("kind", "text")],
})

export const INTERFACE_DETAIL = testModel({
  name: "InterfaceDetail",
  tableName: "interface_detail",
  label: "Detail",
  labelPlural: "Details",
  fields: [field("id", "uuid"), BACK, field("summary", "text", { required: true })],
})

export const INTERFACE_NOTE = testModel({
  name: "InterfaceNote",
  tableName: "interface_note",
  label: "Note",
  labelPlural: "Notes",
  fields: [field("id", "uuid"), BACK, field("text", "text")],
})

export const MODELS = testModels(INTERFACE, INTERFACE_FIELD, INTERFACE_DETAIL, INTERFACE_NOTE)

export const AN_INTERFACE = { id: "i1", name: "Order" }
export const FIELD_ROWS = [
  { id: "f1", interface_id: "i1", name: "id", kind: "uuid" },
  { id: "f2", interface_id: "i1", name: "total", kind: "number" },
]

/** A request the server received that wrote something. */
export interface Received {
  method: string
  path: string
  body: unknown
}

export interface ServerOptions {
  /** The rows `interface_field` holds. */
  fields?: Record<string, unknown>[]
  /** The rows `interface_detail` holds. */
  details?: Record<string, unknown>[]
  /** How the nested route answers; the default accepts. */
  nested?: (body: Record<string, unknown>) => Response
}

const TABLES: Record<string, keyof Pick<ServerOptions, "fields" | "details">> = { interface_field: "fields", interface_detail: "details" }

/** A server that holds one interface, its fields and its detail, and records the writes it is sent. */
export function interfaceServer(options: ServerOptions = {}): { sent: Sent[]; writes: Received[] } {
  const writes: Received[] = []
  const rules: Answer[] = [
    ({ url, method, body }) => {
      if (url.pathname === "/nested/v1/interface") {
        writes.push({ method, path: url.pathname, body })
        const sentBody = typeof body === "object" && body !== null ? Object.fromEntries(Object.entries(body)) : {}
        return options.nested?.(sentBody) ?? Response.json({ record: { id: "i1", name: "Order" }, children: { fields: { created: [{ id: "new-f", interface_id: "i1", name: "x" }], updated: [], deleted: [] } } })
      }
      const table = Object.keys(TABLES).find((name) => url.pathname.endsWith(`/${name}`))
      if (table !== undefined && method === "GET") return Response.json(options[TABLES[table] ?? "fields"] ?? [])
      if (url.pathname.endsWith("/interface")) {
        if (method === "GET") return Response.json([AN_INTERFACE])
        writes.push({ method, path: url.pathname, body })
        return new Response(null, { status: 204 })
      }
      return null
    },
  ]
  return { sent: stubServer(...rules), writes }
}

/** An `AutoForm` for the interface mounted over `interfaceServer`, with the parts marked. */
export async function showInterfaceForm(props: Partial<AutoFormProps> = {}, options: ServerOptions = {}): Promise<Mounted & ReturnType<typeof interfaceServer>> {
  const server = interfaceServer(options)
  const view = await mount(inProviders(<AutoForm model="interface" {...props} />, { models: MODELS, parts: markedParts }))
  await settle()
  return { ...view, ...server }
}
