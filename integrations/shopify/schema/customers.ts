import type { BigInt, DateTime, JSON, Model, Optional, Role, UUID } from "@supatype/types"

/**
 * A customer. Email, name, phone and the whole object are personal data: a `customers/redact`
 * topic sets them to null for the customer it names, and `shop/redact` deletes every row of the shop.
 * The GraphQL answer reads email and phone through `defaultEmailAddress` and `defaultPhoneNumber`,
 * and lower-cases the state so both maps give the same value.
 */
export type shopify_customer = Model<{
  id: UUID
  shop: string
  legacy_id: BigInt
  gid: string
  email: Optional<string>
  first_name: Optional<string>
  last_name: Optional<string>
  phone: Optional<string>
  state: Optional<string>
  source_updated_at: DateTime
  raw: Optional<JSON<Record<string, unknown>>>
}, {
  tableName: "shopify_customers"
  access: {
    read: Role<"service_role">
    create: Role<"service_role">
    update: Role<"service_role">
    delete: Role<"service_role">
  }
  indexes: [{ name: "shopify_customers_source_key"; fields: ["shop", "legacy_id"]; unique: true }]
  erasure: {
    tenant: "shop"
    subject: "legacy_id"
    subjectFallback: "email"
    personal: ["email", "first_name", "last_name", "phone", "raw"]
  }
  source: {
    integration: "shopify"
    id: "id"
    version: "updated_at"
    columns: { id: "legacy_id"; tenant: "shop"; version: "source_updated_at" }
    save: ["customers/create", "customers/update"]
    remove: ["customers/delete"]
    map: {
      legacy_id: "id"
      gid: "admin_graphql_api_id"
      email: "email"
      first_name: "first_name"
      last_name: "last_name"
      phone: "phone"
      state: "state"
    }
    keep: "raw"
    refetch: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($id: ID!) { customer(id: $id) { id legacyResourceId firstName lastName state updatedAt defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber } } }"
        variables: { id: "gid://shopify/Customer/{id}" }
      }
      at: "data.customer"
      shape: {
        id: "legacyResourceId"
        version: "updatedAt"
        map: {
          legacy_id: "legacyResourceId"
          gid: "id"
          email: "defaultEmailAddress.emailAddress"
          first_name: "firstName"
          last_name: "lastName"
          phone: "defaultPhoneNumber.phoneNumber"
          state: "state|lower"
        }
      }
    }
    firstCopy: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($first: Int!, $after: String) { customers(first: $first, after: $after) { nodes { id legacyResourceId firstName lastName state updatedAt defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber } } pageInfo { hasNextPage endCursor } } }"
        variables: { first: 100 }
      }
      items: "data.customers.nodes"
      page: { style: "graphql-cursor"; pageInfo: "data.customers.pageInfo"; variable: "after" }
      shape: {
        id: "legacyResourceId"
        version: "updatedAt"
        map: {
          legacy_id: "legacyResourceId"
          gid: "id"
          email: "defaultEmailAddress.emailAddress"
          first_name: "firstName"
          last_name: "lastName"
          phone: "defaultPhoneNumber.phoneNumber"
          state: "state|lower"
        }
      }
    }
  }
}>
