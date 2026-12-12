/**
 * The rename journal's shape and how it folds into a schema (RN1). The CLI keeps the journal on disk
 * as `supatype/renames.json`, committed with the project; Cloud's compile is sent it as a request
 * field. Both read it with {@link parseRenameJournal} and hand it to the engine with
 * {@link withRenameJournal}, so a schema carries the same declared renames wherever it is built.
 *
 * Renames are declared, never guessed (D1). Every entry is read by the engine as a declared rename:
 * a database that still has the old column renames it; one two renames behind follows the chain back
 * to the name it has; one that has already applied the rename, or never had the old column, does
 * nothing. An entry is removed only by `supatype rename --prune`, once the target database's history
 * shows it applied.
 */
import { isJsonObject } from "@supatype/shared"
import type { ExtractedSchemaAstV2 } from "./schema-ast-v2.js"

/** Where the journal lives, relative to the directory holding `supatype.config.ts`. */
export const RENAME_JOURNAL_FILE = "supatype/renames.json"

/** The journal format this CLI reads and writes. A newer one is refused, never rewritten. */
export const RENAME_JOURNAL_VERSION = 1

/**
 * A dropped table or column and an added one the engine offers as a possible rename. Renames are
 * declared in the schema, never guessed, so this is only ever asked about.
 */
export interface RenameCandidate {
  kind: "column" | "table"
  /** The table, for a column; the old table, for a table. */
  table: string
  from: string
  to: string
}

/** One recorded answer: `from` was renamed to `to`, said by `declared_by` at `declared_at`. */
export interface RenameJournalEntry extends RenameCandidate {
  id: string
  /** `Name <email>` from git, else the OS user, marked `(OS user)`. */
  declared_by: string
  /** ISO 8601. */
  declared_at: string
}

export interface RenameJournal {
  version: typeof RENAME_JOURNAL_VERSION
  renames: RenameJournalEntry[]
}

/** The journal in `raw` (parsed JSON), or an Error saying what is wrong with it. */
export function parseRenameJournal(raw: unknown): RenameJournal {
  if (!isJsonObject(raw)) throw malformed("expected an object")
  const { version, renames } = raw
  if (version !== RENAME_JOURNAL_VERSION) {
    throw new Error(
      `${RENAME_JOURNAL_FILE} is version ${String(version)}, and this CLI reads version ` +
        `${RENAME_JOURNAL_VERSION}. Update the CLI rather than edit the file.`,
    )
  }
  if (!Array.isArray(renames)) throw malformed("`renames` must be a list")
  return { version: RENAME_JOURNAL_VERSION, renames: renames.map(parseEntry) }
}

function parseEntry(raw: unknown, index: number): RenameJournalEntry {
  const entry = isJsonObject(raw) ? raw : {}
  const text = (key: string): string => {
    const value = entry[key]
    if (typeof value !== "string" || value === "") throw malformed(`entry ${index + 1} has no ${key}`)
    return value
  }
  const kind = text("kind")
  if (kind !== "column" && kind !== "table") throw malformed(`entry ${index + 1} has kind "${kind}"`)
  return {
    id: text("id"),
    kind,
    table: text("table"),
    from: text("from"),
    to: text("to"),
    declared_by: text("declared_by"),
    declared_at: text("declared_at"),
  }
}

function malformed(why: string): Error {
  return new Error(`${RENAME_JOURNAL_FILE} is malformed: ${why}.`)
}

export function sameRename(a: RenameCandidate, b: RenameCandidate): boolean {
  return a.kind === b.kind && a.table === b.table && a.from === b.from && a.to === b.to
}

/** `ast` carrying the journal as its `renameJournal`, for the engine to read; `ast` itself is kept. */
export function withRenameJournal(ast: ExtractedSchemaAstV2, journal: RenameJournal): ExtractedSchemaAstV2 {
  return journal.renames.length === 0 ? ast : { ...ast, renameJournal: journal.renames }
}

/** `journal` without the entries `applied` records, and the entries taken out. */
export function pruneJournal(
  journal: RenameJournal,
  applied: readonly RenameCandidate[],
): { journal: RenameJournal; removed: RenameJournalEntry[] } {
  const isApplied = (entry: RenameJournalEntry) => applied.some((a) => sameRename(a, entry))
  return {
    journal: { ...journal, renames: journal.renames.filter((entry) => !isApplied(entry)) },
    removed: journal.renames.filter(isApplied),
  }
}
