/**
 * What a schema file may import when Cloud compiles it. The files an agent sent are the whole world:
 * a relative import must land on another sent file, and the only package is `@supatype/types`. Nothing
 * else is read, so nothing outside the sent files can reach the compiler (no `fs`, no npm package, no
 * file on the Job's disk through a triple-slash reference).
 */
import ts from "typescript"
import { dirname } from "node:path"
import { resolveTypeModulePath, type SourceReader } from "./type-extractor.js"
import type { Diagnostic } from "./compile-request.js"

const TYPES_PACKAGE = "@supatype/types"

/** True for `@supatype/types` and a subpath of it, such as `@supatype/types/lexical`. */
function isTypesSpecifier(specifier: string): boolean {
  return specifier === TYPES_PACKAGE || specifier.startsWith(`${TYPES_PACKAGE}/`)
}

/** Every module specifier a file names, with the node to report it at; a non-literal one has `text` undefined. */
export interface ModuleReference {
  text: string | undefined
  node: ts.Node
}

function literalText(node: ts.Expression | ts.TypeNode | undefined): string | undefined {
  if (node === undefined) return undefined
  if (ts.isLiteralTypeNode(node)) return ts.isStringLiteralLike(node.literal) ? node.literal.text : undefined
  return ts.isStringLiteralLike(node) ? node.text : undefined
}

function referenceOf(node: ts.Node): ModuleReference | undefined {
  if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined) {
    return { text: literalText(node.moduleSpecifier), node }
  }
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
    return { text: literalText(node.moduleReference.expression), node }
  }
  if (ts.isImportTypeNode(node)) return { text: literalText(node.argument), node }
  if (ts.isCallExpression(node) && isModuleLoad(node)) return { text: literalText(node.arguments[0]), node }
  return undefined
}

/** `import(...)` and `require(...)`, the two calls that load a module. */
function isModuleLoad(call: ts.CallExpression): boolean {
  if (call.expression.kind === ts.SyntaxKind.ImportKeyword) return true
  return ts.isIdentifier(call.expression) && call.expression.text === "require"
}

/** Every module a file names, the way a loader would reach it: imports, re-exports, `import()` and `require()`. */
export function moduleReferences(sourceFile: ts.SourceFile): ModuleReference[] {
  const found: ModuleReference[] = []
  const visit = (node: ts.Node): void => {
    const reference = referenceOf(node)
    if (reference !== undefined) found.push(reference)
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return found
}

function diagnosticAt(sourceFile: ts.SourceFile, node: ts.Node, file: string, message: string): Diagnostic {
  const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
  return { file, line: line + 1, message }
}

/** Triple-slash directives load files by path or by package name, which the Job never allows. */
function directiveDiagnostics(sourceFile: ts.SourceFile, file: string): Diagnostic[] {
  const directives = [...sourceFile.referencedFiles, ...sourceFile.typeReferenceDirectives, ...sourceFile.libReferenceDirectives]
  return directives.map((directive) => {
    const { line } = sourceFile.getLineAndCharacterOfPosition(directive.pos)
    return { file, line: line + 1, message: `/// <reference> of "${directive.fileName}" is not allowed in a schema sent to Cloud` }
  })
}

/**
 * Why `sourceFile` imports something the compile refuses, one diagnostic each. `file` is the path to
 * report (relative to the schema root); `reader` answers which files were sent.
 */
export function importDiagnostics(sourceFile: ts.SourceFile, file: string, reader: SourceReader): Diagnostic[] {
  const out = directiveDiagnostics(sourceFile, file)
  for (const reference of moduleReferences(sourceFile)) {
    const problem = refusedReference(reference.text, sourceFile.fileName, reader)
    if (problem !== undefined) out.push(diagnosticAt(sourceFile, reference.node, file, problem))
  }
  return out
}

function refusedReference(text: string | undefined, fromFile: string, reader: SourceReader): string | undefined {
  if (text === undefined) return "Only a string literal can be imported in a schema sent to Cloud"
  if (isTypesSpecifier(text)) return undefined
  if (!text.startsWith(".")) {
    return `Cannot import "${text}": a schema sent to Cloud may import only its own files and ${TYPES_PACKAGE}`
  }
  if (resolveTypeModulePath(dirname(fromFile), text, reader) === null) {
    return `Cannot find "${text}" among the files sent`
  }
  return undefined
}
