import { useEffect, useState } from "react"
import { Badge, Banner, BlockStack, Card, InlineStack, Layout, Page, Spinner, Text } from "@shopify/polaris"
import { supatype } from "./supatype"
import { exchangeShopifyToken } from "./shopify"

interface ProductRow {
  readonly id: string
  readonly title: string
  readonly handle: string
  readonly status: string | null
  readonly vendor: string | null
}

type ViewState =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "ready"; readonly shop: string; readonly shopId: string; readonly products: ProductRow[] }

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function metadataText(value: unknown, fallback: string): string {
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "bigint") return String(value)
  return fallback
}

async function loadStarter(apply: (state: ViewState) => void): Promise<void> {
  try {
    const tokens = await exchangeShopifyToken()
    const session = await supatype.auth.setSession(tokens)
    if (session.error !== null) throw session.error
    const metadata = session.data.user?.appMetadata ?? {}
    const shop = metadataText(metadata["shop"], "unknown shop")
    const shopId = metadataText(metadata["shop_id"], "")
    const { data, error } = await supatype.from("shopify_products").select("*").order("title", { ascending: true })
    if (error !== null) throw error
    const products = (data ?? []).map((row) => ({
      id: String(row.id),
      title: String(row.title),
      handle: String(row.handle),
      status: typeof row.status === "string" ? row.status : null,
      vendor: typeof row.vendor === "string" ? row.vendor : null,
    }))
    apply({ status: "ready", shop, shopId, products })
  } catch (error) {
    apply({ status: "error", message: messageOf(error) })
  }
}

export default function App() {
  const [state, setState] = useState<ViewState>({ status: "loading" })

  useEffect(() => {
    let active = true
    void loadStarter((next) => {
      if (active) setState(next)
    })
    return () => {
      active = false
    }
  }, [])

  return (
    <Page title="Shopify starter" subtitle="Synced products and an embedded admin page, on Supatype">
      <Layout>
        {state.status === "loading" && <LoadingSection />}
        {state.status === "error" && <ErrorSection message={state.message} />}
        {state.status === "ready" && <ReadySections shop={state.shop} shopId={state.shopId} products={state.products} />}
      </Layout>
    </Page>
  )
}

function LoadingSection() {
  return (
    <Layout.Section>
      <Card>
        <BlockStack gap="300">
          <InlineStack gap="300" blockAlign="center">
            <Spinner size="small" accessibilityLabel="Signing in with Shopify" />
            <Text as="p" variant="bodyMd">
              Signing in with Shopify and loading products...
            </Text>
          </InlineStack>
        </BlockStack>
      </Card>
    </Layout.Section>
  )
}

function ErrorSection({ message }: { message: string }) {
  return (
    <Layout.Section>
      <Banner title="Could not start the app" tone="critical">
        <Text as="p" variant="bodyMd">
          {message}
        </Text>
      </Banner>
    </Layout.Section>
  )
}

function ReadySections({ shop, shopId, products }: { shop: string; shopId: string; products: readonly ProductRow[] }) {
  return (
    <>
      <Layout.Section>
        <Card>
          <BlockStack gap="200">
            <Text as="h2" variant="headingMd">
              Store
            </Text>
            <InlineStack gap="300" blockAlign="center">
              <Badge tone="success">{shop}</Badge>
              {shopId !== "" && (
                <Text as="span" tone="subdued">
                  Shop ID {shopId}
                </Text>
              )}
            </InlineStack>
          </BlockStack>
        </Card>
      </Layout.Section>
      <Layout.Section>
        <Card>
          <BlockStack gap="400">
            <InlineStack align="space-between" blockAlign="center">
              <Text as="h2" variant="headingMd">
                Products
              </Text>
              <Badge tone="info">{`${products.length} synced`}</Badge>
            </InlineStack>
            {products.length === 0 ? (
              <Text as="p" tone="subdued">
                No products synced yet. Shopify copies them on first sign-in and webhooks keep them current.
              </Text>
            ) : (
              <ProductList products={products} />
            )}
          </BlockStack>
        </Card>
      </Layout.Section>
    </>
  )
}

function ProductList({ products }: { products: readonly ProductRow[] }) {
  return (
    <BlockStack gap="300">
      {products.map((product) => (
        <BlockStack key={product.id} gap="050">
          <Text as="p" variant="bodyMd" fontWeight="semibold">
            {product.title}
          </Text>
          <Text as="p" variant="bodySm" tone="subdued">
            {[product.handle, product.status, product.vendor].filter((part): part is string => part !== null && part !== "").join(" / ")}
          </Text>
        </BlockStack>
      ))}
    </BlockStack>
  )
}
