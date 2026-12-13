/**
 * What generated code does to `nested()`: child rows typed from `SupatypeChildren`, in a project of
 * its own because it augments the generated maps. Checked by `tsc --project type-tests/tsconfig.json`;
 * each `@ts-expect-error` fails that check if the line stops being an error.
 */
import type { SupatypeClient } from "../src/index.js"

declare module "../src/index.js" {
  interface SupatypeModels {
    interface_: {
      Row: { id: string; name: string }
      Insert: { id?: string; name: string }
      Update: { id?: string; name?: string }
    }
    interface_field: {
      Row: { id: string; interface_id: string; name: string; type: string }
      Insert: { id?: string; interface_id: string; name: string; type: string }
      Update: { id?: string; interface_id?: string; name?: string; type?: string }
    }
    detail_: {
      Row: { id: string; note: string }
      Insert: { id: string; note: string }
      Update: { id?: string; note?: string }
    }
  }
  interface SupatypeChildren {
    interface_: {
      fields: { table: "interface_field"; kind: "hasMany"; ops: "create" | "update"; omit: "interface_id" }
      detail: { table: "detail_"; kind: "hasOne"; ops: "create" | "update"; omit: never }
    }
  }
}

export async function typed(client: SupatypeClient): Promise<void> {
  await client.nested("interface_").create({
    record: { name: "Order" },
    children: { fields: { create: [{ name: "id", type: "uuid" }] }, detail: { create: { id: "1", note: "n" } } },
  })

  await client.nested("interface_").create({
    record: { name: "Order" },
    // @ts-expect-error the back reference is filled by the route, a child row never carries it
    children: { fields: { create: [{ name: "id", type: "uuid", interface_id: "x" }] } },
  })

  await client.nested("interface_").update(
    { id: "1" },
    {
      // @ts-expect-error a child insert row needs its required columns
      children: { fields: { create: [{ name: "id" }] } },
    },
  )

  await client.nested("interface_").update(
    { id: "1" },
    {
      // @ts-expect-error `fields` allows create and update, not delete
      children: { fields: { delete: [{ id: "f" }] } },
    },
  )

  await client.nested("interface_").update(
    { id: "1" },
    {
      // @ts-expect-error a has-one takes one row, not a list
      children: { detail: { create: [{ id: "1", note: "n" }] } },
    },
  )

  await client.nested("interface_").update(
    { id: "1" },
    {
      // @ts-expect-error the model has no such relation
      children: { nothing: { create: [{}] } },
    },
  )

  // @ts-expect-error the model declares no children
  client.nested("interface_field")
}
