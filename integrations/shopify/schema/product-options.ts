import type { BigInt, Int, JSON, Model, Optional, Role, UUID } from "@supatype/types"

/**
 * A product option, such as Size or Color. A product webhook carries its options inside the
 * product, so the product's `source` writes this table as `children`. Shopify has no webhook topic
 * for an option on its own, so this model's own `source` lists no topics and serves a refetch by id.
 *
 * An option has no `updatedAt` in GraphQL, so there is no version column, and nothing in a GraphQL
 * answer names the product, so `product_legacy_id` is filled by the product's `children` only.
 * GraphQL has no list of options on their own and no `legacyResourceId` for one: the refetch reads
 * the row through the `node` query, and the number in `id` is the part after the last `/`.
 */
export type shopify_product_option = Model<{
  id: UUID
  shop: string
  legacy_id: BigInt
  product_legacy_id: Optional<BigInt>
  name: string
  position: Optional<Int>
  values: Optional<JSON<string[]>>
  raw: Optional<JSON<Record<string, unknown>>>
}, {
  tableName: "shopify_product_options"
  access: {
    read: Role<"service_role">
    create: Role<"service_role">
    update: Role<"service_role">
    delete: Role<"service_role">
  }
  indexes: [{ name: "shopify_product_options_source_key"; fields: ["shop", "legacy_id"]; unique: true }]
  erasure: { tenant: "shop"; personal: [] }
  source: {
    integration: "shopify"
    id: "id"
    columns: { id: "legacy_id"; tenant: "shop" }
    save: []
    remove: []
    map: {
      legacy_id: "id"
      name: "name"
      position: "position"
      values: "values"
    }
    keep: "raw"
    refetch: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($id: ID!) { node(id: $id) { ... on ProductOption { id name position values } } }"
        variables: { id: "gid://shopify/ProductOption/{id}" }
      }
      at: "data.node"
      shape: {
        id: "id|tail"
        map: {
          legacy_id: "id|tail"
          name: "name"
          position: "position"
          values: "values"
        }
      }
    }
  }
}>
