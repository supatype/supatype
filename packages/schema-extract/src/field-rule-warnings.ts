import type { ModelAstV2 } from "./schema-ast-v2.js"
import { isJsonObject } from "@supatype/shared"

type Rule = Record<string, unknown>

/** The DSL spelling of a rule, for a message a schema author reads against their own source. */
export function ruleText(rule: unknown): string {
  if (!isJsonObject(rule)) return "a rule"
  const list = (key: string): string =>
    Array.isArray(rule[key]) ? rule[key].map(ruleText).join(", ") : ""
  switch (rule["type"]) {
    case "public":
      return "Public"
    case "authenticated":
      return "LoggedIn"
    case "private":
      return "Private"
    case "owner":
      return `Owner<"${String(rule["field"])}">`
    case "role":
      return `Role<${Array.isArray(rule["roles"]) ? rule["roles"].map((r) => `"${String(r)}"`).join(" | ") : ""}>`
    case "any":
      return `Any<[${list("rules")}]>`
    case "all":
      return `All<[${list("rules")}]>`
    case "not":
      return `Not<${ruleText(rule["rule"])}>`
    default:
      return typeof rule["type"] === "string" ? rule["type"] : "a rule"
  }
}

/**
 * Whether a write rule is plainly no wider than its read rule. Deliberately conservative: only
 * the cases that are obviously fine are silent, so a rule it cannot judge is reported.
 */
function writeIsCoveredByRead(read: Rule, write: Rule): boolean {
  if (read["type"] === "public" || read["type"] === "authenticated") return true
  if (write["type"] === "private") return true
  if (JSON.stringify(read) === JSON.stringify(write)) return true
  return (
    write["type"] === "all" &&
    Array.isArray(write["rules"]) &&
    write["rules"].some((part) => JSON.stringify(part) === JSON.stringify(read))
  )
}

/**
 * The engine only lets a caller write a column they can also read, so a write rule wider than its
 * read rule never applies on its own. Say so at push, naming who can really write the column.
 */
export function fieldWriteWiderThanReadWarnings(models: readonly ModelAstV2[]): string[] {
  const warnings: string[] = []
  for (const model of models) {
    const fields = model.annotations.platform.access["fields"]
    if (!isJsonObject(fields)) continue
    for (const [column, rules] of Object.entries(fields)) {
      if (!isJsonObject(rules)) continue
      const { read, write } = rules
      if (!isJsonObject(read) || !isJsonObject(write)) continue
      if (writeIsCoveredByRead(read, write)) continue
      warnings.push(
        `Model "${model.name}": field ${column} can only be written by callers who can also read it, ` +
          `so its write rule (${ruleText(write)}) applies only together with its read rule (${ruleText(read)}). ` +
          "A hook that sets it on another caller's write is refused.",
      )
    }
  }
  return warnings
}
