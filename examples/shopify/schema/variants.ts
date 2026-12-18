import type { BigInt, DateTime, Decimal, JSON, Model, Optional, Role, UUID } from "@supatype/types"

/**
 * A product variant. A product webhook carries its variants inside the product, so the product's
 * `source` writes this table as `children`. Shopify has no webhook topic for a variant on its own,
 * so this model's own `source` lists no topics and serves the first copy and a refetch by id.
 */
export type shopify_product_variant = Model<{
  id: UUID
  shop: string
  legacy_id: BigInt
  gid: string
  product_legacy_id: BigInt
  title: string
  sku: Optional<string>
  price: Optional<Decimal<14, 3>>
  source_updated_at: Optional<DateTime>
  raw: Optional<JSON<Record<string, unknown>>>
}, {
  tableName: "shopify_product_variants"
  access: {
    read: Role<"service_role">
    create: Role<"service_role">
    update: Role<"service_role">
    delete: Role<"service_role">
  }
  indexes: [{ name: "shopify_product_variants_source_key"; fields: ["shop", "legacy_id"]; unique: true }]
  erasure: { tenant: "shop"; personal: [] }
  source: {
    integration: "shopify"
    id: "id"
    version: "updated_at"
    columns: { id: "legacy_id"; tenant: "shop"; version: "source_updated_at" }
    save: []
    remove: []
    map: {
      legacy_id: "id"
      gid: "admin_graphql_api_id"
      product_legacy_id: "product_id"
      title: "title"
      sku: "sku"
      price: "price"
    }
    keep: "raw"
    refetch: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($id: ID!) { productVariant(id: $id) { id legacyResourceId title sku price updatedAt product { legacyResourceId } } }"
        variables: { id: "gid://shopify/ProductVariant/{id}" }
      }
      at: "data.productVariant"
      shape: {
        id: "legacyResourceId"
        version: "updatedAt"
        map: {
          legacy_id: "legacyResourceId"
          gid: "id"
          product_legacy_id: "product.legacyResourceId"
          title: "title"
          sku: "sku"
          price: "price"
        }
      }
    }
    firstCopy: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($first: Int!, $after: String) { productVariants(first: $first, after: $after) { nodes { id legacyResourceId title sku price updatedAt product { legacyResourceId } } pageInfo { hasNextPage endCursor } } }"
        variables: { first: 100 }
      }
      items: "data.productVariants.nodes"
      page: { style: "graphql-cursor"; pageInfo: "data.productVariants.pageInfo"; variable: "after" }
      shape: {
        id: "legacyResourceId"
        version: "updatedAt"
        map: {
          legacy_id: "legacyResourceId"
          gid: "id"
          product_legacy_id: "product.legacyResourceId"
          title: "title"
          sku: "sku"
          price: "price"
        }
      }
    }
  }
}>
