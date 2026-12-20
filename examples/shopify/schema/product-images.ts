import type { BigInt, DateTime, Int, JSON, Model, Optional, Role, UUID } from "@supatype/types"

/**
 * An image file in the shop, read as a `MediaImage`. A product webhook names its images with the
 * older product image ids, which are not the ids a `MediaImage` has, and the older GraphQL `Image`
 * cannot be fetched by id. So this model is keyed on the `MediaImage` id and is filled from GraphQL
 * only: its `source` lists no topics, a refetch reads the row through the `node` query, and the
 * first copy lists the shop's image files. `map` names the same GraphQL paths, because no webhook
 * body ever reaches it.
 *
 * A `MediaImage` does not name the product it belongs to, so this table does not link to one. The
 * number in `id` is the part after the last `/`. `url` is null until Shopify has processed the file.
 */
export type shopify_product_image = Model<{
  id: UUID
  shop: string
  legacy_id: BigInt
  gid: string
  alt: Optional<string>
  url: Optional<string>
  width: Optional<Int>
  height: Optional<Int>
  source_updated_at: DateTime
  raw: Optional<JSON<Record<string, unknown>>>
}, {
  tableName: "shopify_product_images"
  access: {
    read: Role<"service_role">
    create: Role<"service_role">
    update: Role<"service_role">
    delete: Role<"service_role">
  }
  indexes: [{ name: "shopify_product_images_source_key"; fields: ["shop", "legacy_id"]; unique: true }]
  erasure: { tenant: "shop"; personal: [] }
  source: {
    integration: "shopify"
    id: "id|tail"
    version: "updatedAt"
    columns: { id: "legacy_id"; tenant: "shop"; version: "source_updated_at" }
    save: []
    remove: []
    map: {
      legacy_id: "id|tail"
      gid: "id"
      alt: "alt"
      url: "image.url"
      width: "image.width"
      height: "image.height"
    }
    keep: "raw"
    refetch: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($id: ID!) { node(id: $id) { ... on MediaImage { id alt updatedAt image { url width height } } } }"
        variables: { id: "gid://shopify/MediaImage/{id}" }
      }
      at: "data.node"
      shape: {
        id: "id|tail"
        version: "updatedAt"
        map: {
          legacy_id: "id|tail"
          gid: "id"
          alt: "alt"
          url: "image.url"
          width: "image.width"
          height: "image.height"
        }
      }
    }
    firstCopy: {
      request: {
        method: "POST"
        path: "/graphql.json"
        graphql: "query ($first: Int!, $after: String) { files(first: $first, after: $after, query: \"media_type:IMAGE\") { nodes { ... on MediaImage { id alt updatedAt image { url width height } } } pageInfo { hasNextPage endCursor } } }"
        variables: { first: 100 }
      }
      items: "data.files.nodes"
      page: { style: "graphql-cursor"; pageInfo: "data.files.pageInfo"; variable: "after" }
      shape: {
        id: "id|tail"
        version: "updatedAt"
        map: {
          legacy_id: "id|tail"
          gid: "id"
          alt: "alt"
          url: "image.url"
          width: "image.width"
          height: "image.height"
        }
      }
    }
  }
}>
