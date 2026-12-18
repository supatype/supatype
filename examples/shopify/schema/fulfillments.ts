import type { BigInt, DateTime, Model, Optional, Role, UUID } from "@supatype/types"

/**
 * A fulfillment, which belongs to an order: `order_legacy_id` is the order's number. Shopify posts
 * `fulfillments/create` and `fulfillments/update`, and has no delete topic for one (a cancelled
 * fulfillment arrives as an update with a cancelled status), so `remove` is empty. The status is
 * lower-cased in the GraphQL map so both maps give the same value.
 *
 * Shopify's GraphQL has no list of fulfillments on their own, so this model has no `firstCopy`:
 * its rows arrive from webhooks and refetches. The webhook body carries the destination address, a
 * customer's personal data, so no copy of the whole object is kept and there is no `raw` column.
 * The tracking number is the first one the fulfillment holds.
 */
export type shopify_fulfillment = Model<{
  id: UUID
  shop: string
  legacy_id: BigInt
  gid: string
  order_legacy_id: BigInt
  name: Optional<string>
  status: Optional<string>
  tracking_company: Optional<string>
  tracking_number: Optional<string>
  source_updated_at: DateTime
}, {
  tableName: "shopify_fulfillments"
  access: {
    read: Role<"service_role">
    create: Role<"service_role">
    update: Role<"service_role">
    delete: Role<"service_role">
  }
  indexes: [{ name: "shopify_fulfillments_source_key"; fields: ["shop", "legacy_id"]; unique: true }]
  erasure: { tenant: "shop"; personal: [] }
  source: {
    integration: "shopify"
    id: "id"
    version: "updated_at"
    columns: { id: "legacy_id"; tenant: "shop"; version: "source_updated_at" }
    save: ["fulfillments/create", "fulfillments/update"]
    remove: []
    map: {
      legacy_id: "id"
      gid: "admin_graphql_api_id"
      order_legacy_id: "order_id"
      name: "name"
      status: "status"
      tracking_company: "tracking_company"
      tracking_number: "tracking_number"
    }
    refetch: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($id: ID!) { fulfillment(id: $id) { id legacyResourceId name status updatedAt order { legacyResourceId } trackingInfo(first: 1) { company number } } }"
        variables: { id: "gid://shopify/Fulfillment/{id}" }
      }
      at: "data.fulfillment"
      shape: {
        id: "legacyResourceId"
        version: "updatedAt"
        map: {
          legacy_id: "legacyResourceId"
          gid: "id"
          order_legacy_id: "order.legacyResourceId"
          name: "name"
          status: "status|lower"
          tracking_company: "trackingInfo.0.company"
          tracking_number: "trackingInfo.0.number"
        }
      }
    }
  }
}>
