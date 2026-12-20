import type { BigInt, DateTime, Decimal, JSON, Model, Optional, Role, UUID } from "@supatype/types"

/**
 * An order. The customer's email and the whole object are personal data, and `customer_legacy_id`
 * is the subject a `customers/redact` topic names. The order itself, its number and its total are
 * kept. By default an app can read only the last 60 days of orders (it needs Shopify's approval
 * for all orders), so a first copy covers that window.
 */
export type shopify_order = Model<{
  id: UUID
  shop: string
  shop_id: Optional<BigInt>
  legacy_id: BigInt
  gid: string
  name: string
  email: Optional<string>
  currency: Optional<string>
  total_price: Optional<Decimal<14, 3>>
  financial_status: Optional<string>
  customer_legacy_id: Optional<BigInt>
  source_updated_at: DateTime
  raw: Optional<JSON<Record<string, unknown>>>
}, {
  tableName: "shopify_orders"
  access: {
    read: Role<"service_role">
    create: Role<"service_role">
    update: Role<"service_role">
    delete: Role<"service_role">
  }
  indexes: [{ name: "shopify_orders_source_key"; fields: ["shop", "legacy_id"]; unique: true }]
  erasure: {
    tenant: "shop"
    subject: "customer_legacy_id"
    subjectFallback: "email"
    personal: ["email", "raw"]
  }
  source: {
    integration: "shopify"
    id: "id"
    version: "updated_at"
    columns: { id: "legacy_id"; tenant: "shop"; version: "source_updated_at"; fromSession: { shop_id: "shop_id" } }
    save: ["orders/create", "orders/updated"]
    remove: ["orders/delete"]
    map: {
      legacy_id: "id"
      gid: "admin_graphql_api_id"
      name: "name"
      email: "email"
      currency: "currency"
      total_price: "total_price"
      financial_status: "financial_status"
      customer_legacy_id: "customer.id"
    }
    keep: "raw"
    children: [{
      path: "line_items"
      table: "shopify_order_line_items"
      parentColumn: "order_legacy_id"
      id: "id"
      columns: { id: "legacy_id"; tenant: "shop" }
      map: {
        legacy_id: "id"
        title: "title"
        sku: "sku"
        quantity: "quantity"
        price: "price"
      }
      keep: "raw"
    }]
    refetch: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($id: ID!) { order(id: $id) { id legacyResourceId name email currencyCode updatedAt displayFinancialStatus totalPriceSet { shopMoney { amount } } customer { legacyResourceId } lineItems(first: 100) { nodes { id title sku quantity originalUnitPriceSet { shopMoney { amount } } } } } }"
        variables: { id: "gid://shopify/Order/{id}" }
      }
      at: "data.order"
      shape: {
        id: "legacyResourceId"
        version: "updatedAt"
        map: {
          legacy_id: "legacyResourceId"
          gid: "id"
          name: "name"
          email: "email"
          currency: "currencyCode"
          total_price: "totalPriceSet.shopMoney.amount"
          financial_status: "displayFinancialStatus|lower"
          customer_legacy_id: "customer.legacyResourceId"
        }
        children: {
          shopify_order_line_items: {
            path: "lineItems.nodes"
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
    }
    firstCopy: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($first: Int!, $after: String) { orders(first: $first, after: $after) { nodes { id legacyResourceId name email currencyCode updatedAt displayFinancialStatus totalPriceSet { shopMoney { amount } } customer { legacyResourceId } lineItems(first: 100) { nodes { id title sku quantity originalUnitPriceSet { shopMoney { amount } } } } } pageInfo { hasNextPage endCursor } } }"
        variables: { first: 100 }
      }
      items: "data.orders.nodes"
      page: { style: "graphql-cursor"; pageInfo: "data.orders.pageInfo"; variable: "after" }
      shape: {
        id: "legacyResourceId"
        version: "updatedAt"
        map: {
          legacy_id: "legacyResourceId"
          gid: "id"
          name: "name"
          email: "email"
          currency: "currencyCode"
          total_price: "totalPriceSet.shopMoney.amount"
          financial_status: "displayFinancialStatus|lower"
          customer_legacy_id: "customer.legacyResourceId"
        }
        children: {
          shopify_order_line_items: {
            path: "lineItems.nodes"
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
    }
  }
}>
