import type { ModelConfig } from "../src/config.js"
import { testField, testModel } from "./support.js"

/** A model keyed on `id`, whose generated docs must not change. */
export const SINGLE_KEY_MODEL: ModelConfig = testModel({
  name: "Post",
  label: "Post",
  labelPlural: "Posts",
  tableName: "post",
  primaryKey: "id",
  fields: [
    testField({ name: "id", widget: "uuid", required: true }),
    testField({ name: "title", label: "Title", required: true }),
    testField({ name: "views", label: "Views", widget: "number" }),
  ],
})

/** A model keyed on `org` and `seat`. */
export const COMPOSITE_KEY_MODEL: ModelConfig = testModel({
  name: "Membership",
  label: "Membership",
  labelPlural: "Memberships",
  tableName: "membership",
  primaryKey: "org",
  primaryKeyColumns: ["org", "seat"],
  fields: [
    testField({ name: "org", label: "Org" }),
    testField({ name: "seat", label: "Seat", widget: "number" }),
    testField({ name: "role", label: "Role" }),
  ],
})
