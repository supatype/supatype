import type { BigInt, Decimal, Int, JSON, Model, Optional, Role, UUID } from "@supatype/types"

/**
 * An order line item. An order webhook carries its line items inside the order, so the order's
 * `source` writes this table as `children`. Shopify has no webhook topic for a line item on its
 * own, so this model's own `source` lists no topics and serves a refetch by id.
 *
 * A line item has no `updatedAt` and no `legacyResourceId` in GraphQL, so there is no version
 * column and the refetch reads the row through the `node` query, taking the number from the part
 * of `id` after the last `/`. GraphQL has no list of line items on their own, so there is no
 * `firstCopy`, and nothing in a GraphQL answer names the order, so `order_legacy_id` is filled by
 * the order's `children` only. The price is the unit price in the shop's currency before discounts.
 */
export type shopify_order_line_item = Model<{
  id: UUID
  shop: string
  legacy_id: BigInt
  order_legacy_id: Optional<BigInt>
  title: string
  sku: Optional<string>
  quantity: Int
  price: Optional<Decimal<14, 3>>
  raw: Optional<JSON<Record<string, unknown>>>
}, {
  tableName: "shopify_order_line_items"
  access: {
    read: Role<"service_role">
    create: Role<"service_role">
    update: Role<"service_role">
    delete: Role<"service_role">
  }
  indexes: [{ name: "shopify_order_line_items_source_key"; fields: ["shop", "legacy_id"]; unique: true }]
  erasure: { tenant: "shop"; personal: [] }
  source: {
    integration: "shopify"
    id: "id"
    columns: { id: "legacy_id"; tenant: "shop" }
    save: []
    remove: []
    map: {
      legacy_id: "id"
      title: "title"
      sku: "sku"
      quantity: "quantity"
      price: "price"
    }
    keep: "raw"
    refetch: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($id: ID!) { node(id: $id) { ... on LineItem { id title sku quantity originalUnitPriceSet { shopMoney { amount } } } } }"
        variables: { id: "gid://shopify/LineItem/{id}" }
      }
      at: "data.node"
      shape: {
        id: "id|tail"
        map: {
          legacy_id: "id|tail"
          title: "title"
          sku: "sku"
          quantity: "quantity"
          price: "originalUnitPriceSet.shopMoney.amount"
        }
      }
    }
  }
}>
