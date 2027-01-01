import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { manifestMaps } from "../src/manifest-maps.js"
import { emailSecretNames, manifestEmails } from "../src/model-emails.js"
import { extractSchemaAstFromTypes } from "../src/type-extractor.js"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const IMPORTS =
  'import type { Model, UUID, Public, Email, Optional, Role, Int, RichText, RelatedTo, HasMany, Blocks, Block, Localized, Timestamp, Decimal, WithTimestamps } from "@supatype/types"'

function extract(body: string): ReturnType<typeof extractSchemaAstFromTypes> {
  const dir = mkdtempSync(join(tmpdir(), "supatype-emails-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(schemaPath, `${IMPORTS}\n\n${body}\n`, "utf8")
  return extractSchemaAstFromTypes(schemaPath, dir)
}

const FIELDS = `{
  id: UUID
  name: string
  email: Email
  backup: Optional<Email>
  guests: Int
  price: Decimal<10, 2>
  status: "pending" | "confirmed"
  paid: boolean
  startsAt: Timestamp
  notes: RichText
  extras: string[]
  title: Localized<string>
  secretNote: string
  owner: RelatedTo<Person>
}`

const PERSON = `export type Person = Model<{ id: UUID; name: string }, { access: { read: Public } }>`

const schema = (emails: string, access = "{ read: Public }"): string => `
${PERSON}
export type Booking = Model<${FIELDS}, {
  access: ${access}
  emails: ${emails}
}>`

const one = (body: string): string => `{ confirmed: ${body} }`
const booking = (ast: ReturnType<typeof extractSchemaAstFromTypes>): unknown =>
  ast?.models.find((model) => model.name === "Booking")?.annotations.platform.emails

const HIDDEN = `{ read: Public; fields: { secretNote: { read: Role<"admin"> }; owner: { read: Role<"admin"> } } }`

describe("reading an emails block", () => {
  it("carries each declaration through to the AST", () => {
    const ast = extract(
      schema(`{
        bookingConfirmed: { on: ["update"]; when: { status: "confirmed"; guests: 2; paid: false }; to: "email"; details: ["name", "guests", "startsAt", "price"] }
        newBooking: { on: ["create"]; to: "env(OWNER_EMAIL)" }
      }`),
    )
    expect(booking(ast)).toEqual({
      bookingConfirmed: {
        on: ["update"],
        when: { status: "confirmed", guests: 2, paid: false },
        to: "email",
        details: ["name", "guests", "startsAt", "price"],
      },
      newBooking: { on: ["create"], to: "env(OWNER_EMAIL)" },
    })
  })

  it("lists every declared email name, sorted, at the top of the AST", () => {
    const ast = extract(`
      export type A = Model<{ id: UUID }, { emails: { zebra: { on: ["create"]; to: "env(TO)" } } }>
      export type B = Model<{ id: UUID }, { emails: { apple: { on: ["create"]; to: "env(TO)" } } }>
    `)
    expect(ast?.emails).toEqual(["apple", "zebra"])
  })

  it("leaves the top-level list out when no email is declared", () => {
    const ast = extract(PERSON)
    expect(ast !== null && "emails" in ast).toBe(false)
  })

  it("accepts a restricted field listed in privateDetails, in details and in when", () => {
    const ast = extract(
      schema(one(`{ on: ["create"]; to: "email"; when: { secretNote: "x" }; details: ["secretNote"]; privateDetails: ["secretNote"] }`), HIDDEN),
    )
    expect(manifestEmails(ast)["booking"]?.["confirmed"]?.details).toEqual({ secretNote: "secretNote" })
  })

  it("accepts a column a composite adds", () => {
    const ast = extract(
      `export type Note = Model<WithTimestamps<{ id: UUID }>, { emails: { made: { on: ["create"]; to: "env(TO)"; details: ["created_at"] } } }>`,
    )
    expect(manifestEmails(ast)["note"]?.["made"]?.details).toEqual({ created_at: "created_at" })
  })

  it("does not treat a write rule alone as hiding a field", () => {
    const ast = extract(
      schema(one(`{ on: ["create"]; to: "email"; details: ["name"] }`), `{ read: Public; fields: { name: { write: Role<"admin"> } } }`),
    )
    expect(manifestEmails(ast)["booking"]?.["confirmed"]?.details).toEqual({ name: "name" })
  })
})

const REFUSED: Array<[string, string, string]> = [
  ["an unknown detail", `{ on: ["create"]; to: "email"; details: ["nmae"] }`, '`emails.confirmed.details` names "nmae", which is not a field'],
  ["an unknown when field", `{ on: ["create"]; to: "email"; when: { stauts: "confirmed" } }`, '`emails.confirmed.when` names "stauts", which is not a field'],
  ["a missing recipient field", `{ on: ["create"]; to: "emial" }`, '`emails.confirmed.to` names "emial", which is not a field'],
  ["a recipient that is not an Email", `{ on: ["create"]; to: "name" }`, '`emails.confirmed.to` names "name", which is not an Email field'],
  ["no recipient", `{ on: ["create"] }`, "`emails.confirmed.to` must be"],
  ["a bad env name", `{ on: ["create"]; to: "env(NOT A NAME)" }`, "`emails.confirmed.to` must be"],
  ["an empty on", `{ on: []; to: "email" }`, "`emails.confirmed.on` must name at least one"],
  ["a repeated event", `{ on: ["create", "create"]; to: "email" }`, 'names "create" more than once'],
  ["delete", `{ on: ["delete"]; to: "email" }`, 'names "delete"'],
  ["an unknown setting", `{ on: ["create"]; to: "email"; subject: "Hi" }`, "`emails.confirmed.subject` is not a setting"],
  ["an unreadable when", `{ on: ["create"]; to: "email"; when: { name: string } }`, "`emails.confirmed.when` could not be read"],
  ["an empty when", `{ on: ["create"]; to: "email"; when: {} }`, "`emails.confirmed.when` is empty"],
  ["a relation", `{ on: ["create"]; to: "email"; details: ["owner"] }`, '`emails.confirmed.details` names "owner", which is a relation field'],
  ["rich text", `{ on: ["create"]; to: "email"; details: ["notes"] }`, '"notes", which is a richText field'],
  ["a list", `{ on: ["create"]; to: "email"; details: ["extras"] }`, '"extras", which is a array field'],
  ["a localized field", `{ on: ["create"]; to: "email"; details: ["title"] }`, '"title", which is a localized field'],
  ["a repeated detail", `{ on: ["create"]; to: "email"; details: ["name", "name"] }`, 'names "name" more than once'],
  ["a value of the wrong type", `{ on: ["create"]; to: "email"; when: { guests: "2" } }`, '`emails.confirmed.when.guests` must be a whole number'],
  ["a value outside the enum", `{ on: ["create"]; to: "email"; when: { status: "done" } }`, '`emails.confirmed.when.status` must be one of "pending", "confirmed"'],
  ["a when on a time", `{ on: ["create"]; to: "email"; when: { startsAt: "2027-01-01" } }`, '`emails.confirmed.when` names "startsAt", which is a datetime field'],
  ["a privateDetails name that is unused", `{ on: ["create"]; to: "email"; privateDetails: ["name"] }`, '`emails.confirmed.privateDetails` names "name", which is in neither'],
]

const HIDDEN_REFUSED: Array<[string, string, string]> = [
  ["a restricted detail", `{ on: ["create"]; to: "email"; details: ["secretNote"] }`, '`emails.confirmed.details` names "secretNote", which has a read rule'],
  ["a restricted when", `{ on: ["create"]; to: "email"; when: { secretNote: "x" } }`, '`emails.confirmed.when` names "secretNote", which has a read rule'],
]

describe("refusing what push cannot serve", () => {
  it.each(REFUSED)("refuses %s", (_case, body, message) => {
    expect(() => extract(schema(one(body)))).toThrow(message)
    expect(() => extract(schema(one(body)))).toThrow('Model "Booking"')
  })

  it.each(HIDDEN_REFUSED)("refuses %s", (_case, body, message) => {
    expect(() => extract(schema(one(body), HIDDEN))).toThrow(message)
  })

  it("refuses a restricted relation column that a declared field holds", () => {
    const body = `
      ${PERSON}
      export type Booking = Model<{ id: UUID; writer_id: UUID; author: RelatedTo<Person, { columns: ["writer_id"] }> }, {
        access: { read: Public; fields: { author: { read: Role<"admin"> } } }
        emails: { made: { on: ["create"]; to: "env(TO)"; details: ["writer_id"] } }
      }>`
    expect(() => extract(body)).toThrow('names "writer_id", which has a read rule')
  })

  it("refuses an empty block, a bad name and the same name on two models", () => {
    expect(() => extract(schema(`{}`))).toThrow("names no email")
    expect(() => extract(schema(`{ "1st": { on: ["create"]; to: "email" } }`))).toThrow("is not an email name")
    expect(() =>
      extract(`
        export type A = Model<{ id: UUID }, { emails: { shared: { on: ["create"]; to: "env(TO)" } } }>
        export type B = Model<{ id: UUID }, { emails: { shared: { on: ["create"]; to: "env(TO)" } } }>
      `),
    ).toThrow('Emails must have unique names across models: "shared"')
  })
})

describe("the emails manifest map", () => {
  it("is keyed by table and email name, with the recipient as a column or an env name", () => {
    const ast = extract(
      schema(`{
        confirmed: { on: ["update"]; when: { status: "confirmed" }; to: "email"; details: ["name"] }
        made: { on: ["create"]; to: "env(OWNER_EMAIL)" }
      }`),
    )
    expect(manifestMaps(ast, {}).emails).toEqual({
      booking: {
        confirmed: {
          model: "Booking",
          events: ["update"],
          when: { status: "confirmed" },
          to: { column: "email" },
          details: { name: "name" },
        },
        made: { model: "Booking", events: ["create"], to: { env: "OWNER_EMAIL" }, details: {} },
      },
    })
    expect(emailSecretNames(ast)).toEqual(["OWNER_EMAIL"])
  })

  it("is empty for a schema with no declaration and skips malformed AST entries", () => {
    expect(manifestMaps(extract(PERSON), {}).emails).toEqual({})
    expect(manifestEmails({ models: [{ name: "Bad", annotations: { platform: { emails: { x: 5 } } } }] })).toEqual({})
  })
})
