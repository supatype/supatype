import type { BigInt, DateTime, JSON, Model, Optional, Role, UUID } from "@supatype/types"

/**
 * A collection of products. Shopify posts `collections/create`, `collections/update` and
 * `collections/delete`, and the GraphQL `collections` list serves the first copy. The collection's
 * products and its sort order are not copied: GraphQL spells the sort order in capitals with an
 * underscore and a webhook uses a hyphen, so the two maps would not give the same value.
 */
export type shopify_collection = Model<{
  id: UUID
  shop: string
  legacy_id: BigInt
  gid: string
  title: string
  handle: string
  source_updated_at: DateTime
  raw: Optional<JSON<Record<string, unknown>>>
}, {
  tableName: "shopify_collections"
  access: {
    read: Role<"service_role">
    create: Role<"service_role">
    update: Role<"service_role">
    delete: Role<"service_role">
  }
  indexes: [{ name: "shopify_collections_source_key"; fields: ["shop", "legacy_id"]; unique: true }]
  erasure: { tenant: "shop"; personal: [] }
  source: {
    integration: "shopify"
    id: "id"
    version: "updated_at"
    columns: { id: "legacy_id"; tenant: "shop"; version: "source_updated_at" }
    save: ["collections/create", "collections/update"]
    remove: ["collections/delete"]
    map: {
      legacy_id: "id"
      gid: "admin_graphql_api_id"
      title: "title"
      handle: "handle"
    }
    keep: "raw"
    refetch: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($id: ID!) { collection(id: $id) { id legacyResourceId title handle updatedAt } }"
        variables: { id: "gid://shopify/Collection/{id}" }
      }
      at: "data.collection"
      shape: {
        id: "legacyResourceId"
        version: "updatedAt"
        map: {
          legacy_id: "legacyResourceId"
          gid: "id"
          title: "title"
          handle: "handle"
        }
      }
    }
    firstCopy: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($first: Int!, $after: String) { collections(first: $first, after: $after) { nodes { id legacyResourceId title handle updatedAt } pageInfo { hasNextPage endCursor } } }"
        variables: { first: 100 }
      }
      items: "data.collections.nodes"
      page: { style: "graphql-cursor"; pageInfo: "data.collections.pageInfo"; variable: "after" }
      shape: {
        id: "legacyResourceId"
        version: "updatedAt"
        map: {
          legacy_id: "legacyResourceId"
          gid: "id"
          title: "title"
          handle: "handle"
        }
      }
    }
  }
}>
