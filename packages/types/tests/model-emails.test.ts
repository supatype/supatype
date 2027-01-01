import { describe, expectTypeOf, it } from "vitest"
import type { BigInt, Email, Int, LocalizedModel, Model, ModelEmails, Optional, RelatedTo, Timestamp, UUID, WithTimestamps } from "../src/index.js"

// Every `@ts-expect-error` here is an error an editor must show. `typecheck` fails on one that is not.
type Person = Model<{ id: UUID }>
type Fields = {
  id: UUID
  name: string
  email: Email
  backup: Optional<Email>
  guests: Int
  paid: boolean
  status: "pending" | "confirmed"
  startsAt: Timestamp
  owner: RelatedTo<Person>
}

export type Accepted = Model<
  Fields,
  {
    emails: {
      confirmed: {
        on: ["update"]
        when: { status: "confirmed"; guests: 2; paid: true; name: "x" }
        to: "email"
        details: ["name", "guests", "startsAt", "id"]
        privateDetails: ["name"]
      }
      made: { on: ["create", "update"]; to: "env(OWNER_EMAIL)"; perAddressPerDay: 20 }
      spare: { on: readonly ["create"]; to: "backup"; details: readonly ["status"] }
    }
  }
>

// A string is the only exact way to write a number past what JavaScript holds.
export type AcceptedBigInt = Model<
  { id: UUID; total: BigInt },
  { emails: { made: { on: ["create"]; when: { total: "9007199254740993" }; to: "env(TO)" }; small: { on: ["create"]; when: { total: 5 }; to: "env(TO)" } } }
>

// @ts-expect-error text that is not a whole number
export type WrongBigInt = Model<{ id: UUID; total: BigInt }, { emails: { a: { on: ["create"]; when: { total: "many" }; to: "env(TO)" } } }>

export type AcceptedComposite = Model<
  WithTimestamps<{ id: UUID }>,
  { emails: { made: { on: ["create"]; to: "env(TO)"; details: ["created_at"] } } }
>

export type AcceptedLocalized = LocalizedModel<
  { id: UUID; email: Email },
  { emails: { made: { on: ["create"]; to: "email"; details: ["id"] } } }
>

// @ts-expect-error a detail that is not a field
export type UnknownDetail = Model<Fields, { emails: { a: { on: ["create"]; to: "email"; details: ["nmae"] } } }>

// @ts-expect-error a private detail that is not a field
export type UnknownPrivate = Model<Fields, { emails: { a: { on: ["create"]; to: "email"; privateDetails: ["nmae"] } } }>

// @ts-expect-error a recipient that is not an Email field
export type NotEmail = Model<Fields, { emails: { a: { on: ["create"]; to: "name" } } }>

// @ts-expect-error a recipient that is not a field
export type NoSuchRecipient = Model<Fields, { emails: { a: { on: ["create"]; to: "emial" } } }>

// @ts-expect-error a literal address
export type Literal = Model<Fields, { emails: { a: { on: ["create"]; to: "someone@example.com" } } }>

// @ts-expect-error delete sends nothing
export type Delete = Model<Fields, { emails: { a: { on: ["delete"]; to: "email" } } }>

// @ts-expect-error a when key that is not a field, on its own
export type UnknownWhen = Model<Fields, { emails: { a: { on: ["create"]; to: "email"; when: { stauts: "confirmed" } } } }>

// @ts-expect-error a when key that is not a field, beside a good one
export type UnknownWhenBeside = Model<Fields, { emails: { a: { on: ["create"]; to: "email"; when: { status: "confirmed"; nmae: "x" } } } }>

// @ts-expect-error a value the field cannot hold
export type WrongValue = Model<Fields, { emails: { a: { on: ["create"]; to: "email"; when: { guests: "two" } } } }>

// @ts-expect-error a value outside the choices
export type WrongChoice = Model<Fields, { emails: { a: { on: ["create"]; to: "email"; when: { status: "done" } } } }>

// @ts-expect-error a daily number in words
export type WordyLimit = Model<Fields, { emails: { a: { on: ["create"]; to: "email"; perAddressPerDay: "5" } } }>

// @ts-expect-error a relation has no value to compare
export type WhenRelation = Model<Fields, { emails: { a: { on: ["create"]; to: "email"; when: { owner: "x" } } } }>

describe("ModelMeta.emails", () => {
  it("takes the Email fields and env references as recipients, and nothing else", () => {
    type To = ModelEmails<Fields>[string]["to"]
    expectTypeOf<To>().toEqualTypeOf<"email" | "backup" | `env(${string})`>()
  })
})
