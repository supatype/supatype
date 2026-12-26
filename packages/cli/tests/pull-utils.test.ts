import { describe, it, expect } from "vitest"
import {
  databaseStateToSchemaScaffold,
  introspectColumnToColumnInfo,
  pgTypeToField,
  pgTypeToModelField,
  toCamelCase,
  type ColumnInfo,
} from "../src/pull-utils.js"

function col(overrides: Partial<ColumnInfo> & { pgType: string }): ColumnInfo {
  return {
    name: "col",
    nullable: true,
    isPrimary: false,
    isUnique: false,
    hasDefault: false,
    ...overrides,
  }
}

describe("pgTypeToField()", () => {
  it.each([
    ["uuid", "field.uuid("],
    ["text", "field.text("],
    ["varchar(255)", "field.text("],
    ["character varying", "field.text("],
    ["int4", "field.integer("],
    ["integer", "field.integer("],
    ["int8", "field.bigInt("],
    ["bigint", "field.bigInt("],
    ["int2", "field.smallInt("],
    ["smallint", "field.smallInt("],
    ["float8", "field.float("],
    ["double precision", "field.float("],
    ["real", "field.float("],
    ["numeric", "field.decimal("],
    ["decimal", "field.decimal("],
    ["bool", "field.boolean("],
    ["boolean", "field.boolean("],
    ["date", "field.date("],
    ["timestamp", "field.timestamp("],
    ["timestamptz", "field.datetime("],
    ["timestamp with time zone", "field.datetime("],
    ["json", "field.json("],
    ["jsonb", "field.json("],
    ["inet", "field.ip("],
    ["cidr", "field.cidr("],
    ["macaddr", "field.macaddr("],
    ["bytea", "field.bytea("],
    ["money", "field.money("],
    ["xml", "field.xml("],
    ["interval", "field.interval("],
    ["tsvector", "field.tsvector("],
    ["tsquery", "field.tsquery("],
  ])("maps %s → %s call", (pgType, expectedPrefix) => {
    const result = pgTypeToField(col({ pgType }))
    expect(result).toContain(expectedPrefix)
  })

  it("unknown types fall back to field.text with a TODO comment", () => {
    const result = pgTypeToField(col({ pgType: "some_custom_type" }))
    expect(result).toContain("field.text(")
    expect(result).toContain("TODO")
    expect(result).toContain("some_custom_type")
  })

  it("nullable column sets required: false", () => {
    const result = pgTypeToField(col({ pgType: "text", nullable: true }))
    expect(result).toContain('"required":false')
  })

  it("non-nullable column sets required: true", () => {
    const result = pgTypeToField(col({ pgType: "text", nullable: false }))
    expect(result).toContain('"required":true')
  })

  it("primary key column sets primaryKey: true", () => {
    const result = pgTypeToField(
      col({ pgType: "uuid", isPrimary: true, nullable: false }),
    )
    expect(result).toContain('"primaryKey":true')
  })

  it("unique (non-PK) column sets unique: true", () => {
    const result = pgTypeToField(
      col({ pgType: "text", isUnique: true, isPrimary: false }),
    )
    expect(result).toContain('"unique":true')
  })

  it("primary key column does not also set unique (redundant)", () => {
    const result = pgTypeToField(
      col({ pgType: "uuid", isPrimary: true, isUnique: true }),
    )
    expect(result).not.toContain('"unique"')
  })

  it("jsonb column includes jsonb: true spread", () => {
    const result = pgTypeToField(col({ pgType: "jsonb" }))
    expect(result).toContain("jsonb: true")
  })

  it("plain json column does not include jsonb spread", () => {
    const result = pgTypeToField(col({ pgType: "json" }))
    expect(result).not.toContain("jsonb")
  })
})

describe("introspectColumnToColumnInfo()", () => {
  it("maps engine column → pgType and flags", () => {
    const out = introspectColumnToColumnInfo({
      name: "id",
      dataType: "uuid",
      udtName: "uuid",
      nullable: false,
      default: "gen_random_uuid()",
    })
    expect(out).toEqual({
      name: "id",
      pgType: "uuid",
      nullable: false,
      isPrimary: true,
      isUnique: false,
      hasDefault: true,
    })
  })

  it("treats empty default as no default", () => {
    const out = introspectColumnToColumnInfo({
      name: "x",
      dataType: "text",
      udtName: "text",
      nullable: true,
      default: "",
    })
    expect(out.hasDefault).toBe(false)
  })
})

describe("toCamelCase()", () => {
  it.each([
    ["user", "User"],
    ["blog_post", "BlogPost"],
    ["order_line_item", "OrderLineItem"],
    ["saas_tenant", "SaasTenant"],
    ["alreadyCamel", "AlreadyCamel"],
    ["a", "A"],
    ["api_key", "ApiKey"],
  ])("converts %s → %s", (input, expected) => {
    expect(toCamelCase(input)).toBe(expected)
  })
})

describe("identity and generated columns in the scaffold", () => {
  const field = (col: Parameters<typeof introspectColumnToColumnInfo>[0], identityColumns = true) =>
    pgTypeToModelField(introspectColumnToColumnInfo(col, { identityColumns }))

  it("declares an identity column as one", () => {
    const base = { dataType: "integer", nullable: false, isIdentity: true }
    expect(field({ ...base, name: "id", udtName: "int4", identityGeneration: "ALWAYS" })).toBe("id: Identity<number>")
    expect(field({ ...base, name: "n", udtName: "int8", identityGeneration: "BY DEFAULT" })).toBe(
      'n: Identity<bigint, "by-default">',
    )
    expect(field({ ...base, name: "s", udtName: "int2", identityGeneration: "ALWAYS" })).toBe(
      's: SmallInt<{ identity: "always" }>',
    )
  })

  it("declares a generated column with its expression", () => {
    expect(
      field({
        name: "title_lower",
        dataType: "text",
        udtName: "text",
        nullable: true,
        isGenerated: true,
        generationExpression: "lower(title)",
      }),
    ).toBe('title_lower: Optional<Generated<string, "lower(title)">>')
  })

  it("leaves a plain column as it was", () => {
    expect(field({ name: "n", dataType: "integer", udtName: "int4", nullable: false })).toBe("n: Int")
  })

  it("declares a serial as AutoIncrement", () => {
    const serial = { dataType: "integer", nullable: false, default: "nextval('t_id_seq'::regclass)" }
    expect(field({ ...serial, name: "id", udtName: "int4" })).toBe("id: AutoIncrement<number>")
    expect(field({ ...serial, name: "n", udtName: "int8" })).toBe("n: AutoIncrement<bigint>")
  })

  it("drafts plain fields, saying why, for an engine without identity_columns", () => {
    const identity = { name: "id", dataType: "integer", udtName: "int4", nullable: false, isIdentity: true }
    expect(field({ ...identity, identityGeneration: "ALWAYS" }, false)).toBe(
      "id: Int // TODO: an identity column; this engine does not support identity and generated columns: update it, or declare it by hand",
    )
    const serial = { name: "n", dataType: "integer", udtName: "int4", nullable: false, default: "nextval('s'::regclass)" }
    expect(field(serial, false)).toBe("n: Int")
  })
})

/**
 * `supatype pull` drafted every uuid `id` as SupatypeAuthUserId, which declares the row's key to be
 * an auth user's id, so a pulled `orders` table was modelled as one row per user. And a table whose
 * name the model name does not map back to (`HTTPLog` for a table `http_log` maps to `h_t_t_p_log`)
 * was pushed back under the derived name, as a new, empty table.
 */
describe("databaseStateToSchemaScaffold()", () => {
  const uuidId = { name: "id", dataType: "uuid", udtName: "uuid", nullable: false }
  const scaffold = (table: string): string =>
    databaseStateToSchemaScaffold({ tables: [{ name: table, columns: [uuidId] }] })

  it("drafts a uuid id as UUID, not an auth user's id", () => {
    const out = scaffold("orders")
    expect(out).toMatch(/^ {2}id: UUID$/m)
    expect(out).not.toContain("id: SupatypeAuthUserId")
  })

  it("names the table when the model name would derive a different one", () => {
    expect(scaffold("HTTPLog")).toContain('  tableName: "HTTPLog",')
    expect(scaffold("Orders")).toContain('  tableName: "Orders",')
  })

  it("leaves tableName out when the model name derives the same table", () => {
    expect(scaffold("blog_posts")).toContain("export type BlogPosts = Model<{")
    expect(scaffold("blog_posts")).not.toContain("tableName")
  })
})

/**
 * Decision D5 (local test round 3): a pulled table's draft gave `Public` for every access rule,
 * whatever its RLS policies were, so a draft pushed unchanged opened the table to everyone. The
 * draft is closed instead, with a TODO naming each policy found on the table.
 */
describe("databaseStateToSchemaScaffold() access rules", () => {
  const posts = { name: "posts", columns: [{ name: "id", dataType: "uuid", udtName: "uuid", nullable: false }] }
  const policies = [
    { table: "posts", name: "posts_read_all", command: "SELECT" },
    { table: "posts", name: "posts_owner_write", command: "ALL" },
    { table: "other", name: "other_read", command: "SELECT" },
  ]

  it("drafts every rule closed, never Public", () => {
    const draft = databaseStateToSchemaScaffold({ tables: [posts], rlsPolicies: policies })
    expect(draft).not.toMatch(/: Public/)
    for (const op of ["read", "create", "update", "delete"]) expect(draft).toContain(`    ${op}: Private`)
  })

  it("names each RLS policy on the table in a TODO, and no other table's", () => {
    const draft = databaseStateToSchemaScaffold({ tables: [posts], rlsPolicies: policies })
    expect(draft).toContain('// TODO: closed until you write its rules. RLS policies on "posts": "posts_read_all" (SELECT), "posts_owner_write" (ALL).')
    expect(draft).not.toContain("other_read")
  })

  // A policy is named by whoever wrote it, and a name can hold a newline or `*/`. Written raw into
  // the one-line comment, the rest of the name became code and the scaffold did not parse.
  it("keeps the TODO one line whatever a policy's name or command holds", () => {
    const NL = String.fromCharCode(10)
    const odd = [{ table: "posts", name: `line one${NL}read: Public */ x`, command: `q${NL}z` }]
    const draft = databaseStateToSchemaScaffold({ tables: [posts], rlsPolicies: odd })
    const todo = draft.split(NL).find((line) => line.includes("TODO: closed"))
    const escaped = (text: string): string => JSON.stringify(text)
    expect(todo).toBe(
      `  // TODO: closed until you write its rules. RLS policies on "posts": ${escaped(odd[0]!.name)} (${escaped(odd[0]!.command)}).`,
    )
    expect(draft).not.toMatch(/^read: Public/m)
  })

  // JSON.stringify leaves U+2028 and U+2029 as they are, and TypeScript ends a `//` comment at
  // either, so a name holding one still put the rest of it into the scaffold as code.
  it("keeps the TODO one line when a policy's name holds a line or paragraph separator", () => {
    const separators = [String.fromCharCode(0x2028), String.fromCharCode(0x2029)]
    const odd = separators.map((sep, i) => ({ table: "posts", name: `p${i}${sep}read: Public`, command: "r" }))
    const draft = databaseStateToSchemaScaffold({ tables: [posts], rlsPolicies: odd })
    for (const sep of separators) expect(draft).not.toContain(sep)
    const todo = draft.split(String.fromCharCode(10)).find((line) => line.includes("TODO: closed"))
    expect(todo).toContain(`"p0${String.fromCharCode(92)}u2028read: Public" (SELECT)`)
    expect(todo).toContain(`"p1${String.fromCharCode(92)}u2029read: Public" (SELECT)`)
  })

  // An index's columns went into the scaffold as `"${name}"`, so a column named with a quote
  // closed the string early. Each is a JSON string now, which TypeScript reads as the same name.
  it("writes an index's column names as valid string literals", () => {
    const quoted = 'say "hi"'
    const table = { name: "posts", columns: [{ name: quoted, dataType: "text", udtName: "text", nullable: false }] }
    const indexes = [{ table: "posts", name: "i", columns: [quoted, "id"], unique: false, method: "btree", isPrimary: false }]
    const draft = databaseStateToSchemaScaffold({ tables: [table], indexes })
    expect(draft).toContain(`{ fields: [${JSON.stringify(quoted)}, "id"] },`)
  })

  it("says when the table has no RLS policy", () => {
    const draft = databaseStateToSchemaScaffold({ tables: [posts] })
    expect(draft).toContain('// TODO: closed until you write its rules. No RLS policy was found on "posts".')
  })
})

/**
 * #19: a uuid column with a foreign key to `auth.users(id)` is a user's id, and the draft says so
 * with SupatypeAuthUserId and the key's delete rule. The engine reports the referenced schema from
 * 0.7.0 on; an older engine names only the table, and `users` in `auth` cannot be told from any
 * other `users`, so the draft stays a plain UUID rather than guess.
 */
describe("databaseStateToSchemaScaffold() and auth.users foreign keys", () => {
  const userId = { name: "user_id", dataType: "uuid", udtName: "uuid", nullable: false }
  const editorId = { name: "editor_id", dataType: "uuid", udtName: "uuid", nullable: true }
  const authKey = (column: string, onDelete: string, extra: Record<string, unknown> = {}) => ({
    table: "posts",
    name: `posts_${column}_fkey`,
    constraintType: "foreignKey",
    columns: [column],
    foreignSchema: "auth",
    foreignTable: "users",
    foreignColumns: ["id"],
    onDelete,
    ...extra,
  })
  const draft = (constraints: Array<Record<string, unknown>>): string =>
    databaseStateToSchemaScaffold({
      tables: [{ name: "posts", columns: [userId, editorId] }],
      constraints: constraints.map((c) => ({ table: "posts", name: "c", constraintType: "foreignKey", columns: [], ...c })),
    })

  it("drafts a user id with the key's delete rule", () => {
    const out = draft([authKey("user_id", "CASCADE"), authKey("editor_id", "SET NULL")])
    expect(out).toContain('  user_id: SupatypeAuthUserId<{ onDelete: "cascade" }>')
    expect(out).toContain('  editor_id: Optional<SupatypeAuthUserId<{ onDelete: "setNull" }>>')
    expect(draft([authKey("user_id", "RESTRICT")])).toContain('  user_id: SupatypeAuthUserId<{ onDelete: "restrict" }>')
  })

  it("says a key with no delete rule the type can declare would be dropped", () => {
    const out = draft([authKey("user_id", "NO ACTION")])
    expect(out).toMatch(/^ {2}user_id: SupatypeAuthUserId \/\/ TODO: .*ON DELETE NO ACTION.*no foreign key/m)
  })

  it("keeps a plain UUID for an engine that does not report the schema", () => {
    const { foreignSchema: _omitted, ...old } = authKey("user_id", "CASCADE")
    const out = draft([old])
    expect(out).not.toContain("SupatypeAuthUserId<")
    expect(out).toMatch(/^ {2}user_id: UUID$/m)
  })

  it("keeps a plain UUID for a key to another schema, another column, or more than one column", () => {
    for (const other of [
      authKey("user_id", "CASCADE", { foreignSchema: "public" }),
      authKey("user_id", "CASCADE", { foreignColumns: ["email"] }),
      authKey("user_id", "CASCADE", { columns: ["user_id", "editor_id"], foreignColumns: ["id", "id"] }),
    ]) {
      expect(draft([other])).not.toContain("SupatypeAuthUserId<")
    }
  })
})

/**
 * A pulled table's key is the table's real primary key constraint, not whichever column is named
 * `id`. A table keyed on `code` pulled with no `PrimaryKey<>`, so a push would have given it a
 * second, hidden key the database does not have. A key that is not the uuid `id` is wrapped:
 * in `NaturalKey<>` when the database does not fill it (push refuses a typed key on a model not
 * yet in the database, so a pulled schema pushed to a fresh one needs the marker), and in
 * `PrimaryKey<>` when a default, sequence or identity fills it.
 */
describe("databaseStateToSchemaScaffold() primary keys", () => {
  const text = (name: string) => ({ name, dataType: "text", udtName: "text", nullable: false })
  const uuid = (name: string) => ({ name, dataType: "uuid", udtName: "uuid", nullable: false })
  const pk = (table: string, columns: string[]) => ({ table, name: `${table}_pkey`, constraintType: "primaryKey", columns })
  // The engine reports a key as the index backing it.
  const pkIndex = (table: string, columns: string[]) => ({ table, name: `${table}_pkey`, columns, unique: true, method: "btree", isPrimary: true })
  const draft = (columns: Array<ReturnType<typeof text> & { default?: string }>, keyColumns: string[], opts = {}): string =>
    databaseStateToSchemaScaffold({ tables: [{ name: "countries", columns }], indexes: [pkIndex("countries", keyColumns)] }, opts)

  it("reads the key from a primary key constraint when one is sent", () => {
    const out = databaseStateToSchemaScaffold({ tables: [{ name: "countries", columns: [text("code")] }], constraints: [pk("countries", ["code"])] })
    expect(out).toMatch(/^ {2}code: NaturalKey<string>$/m)
  })

  it("wraps a typed text key in NaturalKey", () => {
    const out = draft([text("code"), text("name")], ["code"])
    expect(out).toMatch(/^ {2}code: NaturalKey<string>$/m)
    expect(out).toMatch(/^ {2}name: string$/m)
  })

  it("wraps every column of a composite key", () => {
    const out = draft([uuid("org_id"), uuid("user_id"), text("role")], ["org_id", "user_id"])
    expect(out).toMatch(/^ {2}org_id: NaturalKey<UUID>/m)
    expect(out).toMatch(/^ {2}user_id: NaturalKey<UUID>/m)
    expect(out).not.toMatch(/role: (PrimaryKey|NaturalKey)/)
  })

  it("wraps a uuid id that is only part of a composite key", () => {
    expect(draft([uuid("id"), text("lang")], ["id", "lang"])).toMatch(/^ {2}id: NaturalKey<UUID>$/m)
  })

  it("leaves a uuid id that is the key as plain UUID", () => {
    const out = draft([uuid("id"), text("name")], ["id"])
    expect(out).toMatch(/^ {2}id: UUID$/m)
    expect(out).not.toContain("PrimaryKey<")
  })

  it("wraps an integer id the database does not fill in NaturalKey", () => {
    const out = draft([{ name: "id", dataType: "integer", udtName: "int4", nullable: false }], ["id"])
    expect(out).toMatch(/^ {2}id: NaturalKey<Int>$/m)
  })

  it("wraps a key the database fills by default in PrimaryKey", () => {
    const out = draft([{ ...uuid("ref"), default: "gen_random_uuid()" }], ["ref"])
    expect(out).toMatch(/^ {2}ref: PrimaryKey<UUID>/m)
    expect(out).not.toContain("NaturalKey<")
  })

  it("wraps an identity key in PrimaryKey", () => {
    const identity = { name: "n", dataType: "integer", udtName: "int4", nullable: false, isIdentity: true, identityGeneration: "ALWAYS" }
    const out = draft([identity], ["n"], { identityColumns: true })
    expect(out).toMatch(/^ {2}n: PrimaryKey</m)
  })

  it("wraps a declared AutoIncrement whole", () => {
    const serial = { name: "n", dataType: "integer", udtName: "int4", nullable: false, default: "nextval('s'::regclass)" }
    const out = draft([serial], ["n"], { identityColumns: true })
    expect(out).toMatch(/^ {2}n: PrimaryKey<AutoIncrement<number>>$/m)
  })

  it("imports NaturalKey and PrimaryKey", () => {
    const imports = draft([text("code")], ["code"]).split("\n").find((l) => l.startsWith("import type"))
    expect(imports).toContain(" NaturalKey")
    expect(imports).toContain(" PrimaryKey")
  })

  it("falls back to a uuid id when the engine reports no key constraint", () => {
    const out = databaseStateToSchemaScaffold({ tables: [{ name: "orders", columns: [uuid("id")] }] })
    expect(out).toMatch(/^ {2}id: UUID$/m)
  })
})

describe("databaseStateToSchemaScaffold() drafts only what the table has", () => {
  const column = (name: string, udtName: string, nullable = false) => ({ name, dataType: udtName, udtName, nullable })
  const scaffold = (columns: ReturnType<typeof column>[]) =>
    databaseStateToSchemaScaffold({ tables: [{ name: "things", columns }] })

  it("does not add updated_at to a table that only has created_at", () => {
    const out = scaffold([column("title", "text"), column("created_at", "timestamptz")])
    expect(out).toContain("created_at: Timestamp")
    expect(out).not.toContain("updated_at")
  })

  it("keeps a nullable created_at nullable", () => {
    const out = scaffold([column("created_at", "timestamptz", true)])
    expect(out).toContain("created_at: Optional<Timestamp>")
  })

  it("drafts a slug from title only when the table has a title column", () => {
    expect(scaffold([column("title", "text"), column("slug", "text")])).toContain('slug: Slug<"title">')
    const out = scaffold([column("global_slug", "varchar", true)])
    expect(out).toContain("global_slug: Optional<string>")
    expect(out).not.toContain('Slug<"title">')
  })
})
