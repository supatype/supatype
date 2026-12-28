/** Which functions a config names that the functions folder does not hold, and how to say so. */
import { relative } from "node:path"
import { isServedFunction } from "@supatype/shared"

/** Whether any of `functionsDirs` holds an edge function called `name`. */
export function isFunctionIn(functionsDirs: readonly string[], name: string): boolean {
  return functionsDirs.some((dir) => isServedFunction(dir, name))
}

/** The two files that would make `name` a function, as a person at `cwd` would write them. */
export function missingFunctionHint(functionsDirs: readonly string[], cwd: string, name: string): string {
  const where = (functionsDirs[0] === undefined ? "functions" : relative(cwd, functionsDirs[0]) || functionsDirs[0]).replace(/\\/g, "/")
  return `no ${where}/${name}/index.ts or ${where}/${name}.ts`
}
