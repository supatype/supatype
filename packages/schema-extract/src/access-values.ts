/**
 * A rule that compares a column with one of its own values, written as if the value were a column.
 *
 * A bare string in a comparison names a column, so `Eq<"status", "new">` compares two columns and the push
 * fails with `column "new" does not exist`, which names neither the model nor the rule. Only that mistake is
 * refused here: other unknown names are left to Postgres, because a composite wrapper can add columns the
 * declared fields do not show.
 */

import { isArrayOf, isJsonObject, isShape, isString } from "@supatype/shared"
import type { FieldAstV2 } from "./schema-ast-v2.js"

type Fields = Record<string, FieldAstV2>

const isColumn = isShape({ kind: isString, name: isString })
const isEnum = isShape({ values: isArrayOf(isString) })

/** The value `right` names, when `left` is a column that lists it and the model has no field called that. */
function valueOf(left: unknown, right: unknown, fields: Fields): { column: string; value: string } | null {
  if (!isColumn(left) || !isColumn(right) || left.kind !== "column" || right.kind !== "column") return null
  const field: unknown = Object.hasOwn(fields, left.name) ? fields[left.name] : undefined
  const listed = isEnum(field) && field.values.includes(right.name)
  return listed && !Object.hasOwn(fields, right.name) ? { column: left.name, value: right.name } : null
}

/** Refuses the mistake anywhere in a model's rules, but not inside `Rows<>`, whose columns are another table's. */
export function refuseBareValues(rule: unknown, model: string, fields: Fields): void {
  if (Array.isArray(rule)) {
    for (const part of rule) refuseBareValues(part, model, fields)
    return
  }
  if (!isJsonObject(rule) || rule["kind"] === "rows") return
  const { left, right } = rule
  const found = valueOf(left, right, fields) ?? valueOf(right, left, fields)
  if (found !== null) {
    throw new Error(
      `Model "${model}": an \`access\` rule compares "${found.column}" with "${found.value}" as if that were a column. ` +
        `It is one of the values of "${found.column}": write \`Literal<"${found.value}">\`.`,
    )
  }
  for (const part of Object.values(rule)) refuseBareValues(part, model, fields)
}
