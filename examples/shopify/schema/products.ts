import type { All, BigInt, Claim, DateTime, Eq, JSON, LoggedIn, Model, Optional, Role, UUID } from "@supatype/types"

/**
 * A product. The webhook body names it two ways: `id` (a number) and `admin_graphql_api_id` (a
 * `gid://` string). The GraphQL answer names them `legacyResourceId` and `id`. `legacy_id` is the
 * synced key because a delete webhook carries only the number; `gid` is kept so a GraphQL call can
 * be made for the row. Both maps fill the same columns.
 *
 * The starter lets a signed-in merchant user read the products of the shop in their session. Every
 * other model ships service-role only, as in `integrations/shopify/schema`; add the same shop rule
 * to any other table your screens need.
 */
export type shopify_product = Model<{
  id: UUID
  shop: string
  shop_id: Optional<BigInt>
  legacy_id: BigInt
  gid: string
  title: string
  handle: string
  vendor: Optional<string>
  product_type: Optional<string>
  status: Optional<string>
  source_updated_at: DateTime
  raw: Optional<JSON<Record<string, unknown>>>
}, {
  tableName: "shopify_products"
  access: {
    read: All<[LoggedIn, Eq<"shop", Claim<"app_metadata.shop">>]>
    create: Role<"service_role">
    update: Role<"service_role">
    delete: Role<"service_role">
  }
  indexes: [{ name: "shopify_products_source_key"; fields: ["shop", "legacy_id"]; unique: true }]
  erasure: { tenant: "shop"; personal: [] }
  source: {
    integration: "shopify"
    id: "id"
    version: "updated_at"
    columns: { id: "legacy_id"; tenant: "shop"; version: "source_updated_at"; fromSession: { shop_id: "shop_id" } }
    save: ["products/create", "products/update"]
    remove: ["products/delete"]
    map: {
      legacy_id: "id"
      gid: "admin_graphql_api_id"
      title: "title"
      handle: "handle"
      vendor: "vendor"
      product_type: "product_type"
      status: "status"
    }
    keep: "raw"
    children: [{
      path: "options"
      table: "shopify_product_options"
      parentColumn: "product_legacy_id"
      id: "id"
      columns: { id: "legacy_id"; tenant: "shop" }
      map: {
        legacy_id: "id"
        name: "name"
        position: "position"
        values: "values"
      }
      keep: "raw"
    }, {
      path: "variants"
      table: "shopify_product_variants"
      parentColumn: "product_legacy_id"
      id: "id"
      columns: { id: "legacy_id"; tenant: "shop" }
      map: {
        legacy_id: "id"
        gid: "admin_graphql_api_id"
        title: "title"
        sku: "sku"
        price: "price"
      }
      keep: "raw"
    }]
    refetch: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($id: ID!) { product(id: $id) { id legacyResourceId title handle vendor productType status updatedAt options { id name position values } } }"
        variables: { id: "gid://shopify/Product/{id}" }
      }
      at: "data.product"
      shape: {
        id: "legacyResourceId"
        version: "updatedAt"
        map: {
          legacy_id: "legacyResourceId"
          gid: "id"
          title: "title"
          handle: "handle"
          vendor: "vendor"
          product_type: "productType"
          status: "status|lower"
        }
        children: {
          shopify_product_options: {
            path: "options"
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
    }
    firstCopy: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($first: Int!, $after: String) { products(first: $first, after: $after) { nodes { id legacyResourceId title handle vendor productType status updatedAt options { id name position values } } pageInfo { hasNextPage endCursor } } }"
        variables: { first: 100 }
      }
      items: "data.products.nodes"
      page: { style: "graphql-cursor"; pageInfo: "data.products.pageInfo"; variable: "after" }
      shape: {
        id: "legacyResourceId"
        version: "updatedAt"
        map: {
          legacy_id: "legacyResourceId"
          gid: "id"
          title: "title"
          handle: "handle"
          vendor: "vendor"
          product_type: "productType"
          status: "status|lower"
        }
        children: {
          shopify_product_options: {
            path: "options"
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
    }
  }
}>
