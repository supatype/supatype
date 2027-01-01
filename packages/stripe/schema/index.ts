import type {
  Decimal,
  Default,
  EditorReadOnly,
  Int,
  Model,
  Optional,
  Owner,
  Public,
  RelatedTo,
  Role,
  SupatypeAuthUserId,
  Timestamp,
  UUID,
} from "@supatype/types"

type StripeCurrency =
  | "gbp" | "usd" | "eur" | "aud" | "cad" | "chf" | "nzd" | "sek" | "nok" | "dkk" | "pln" | "czk" | "huf" | "ron"
  | "inr" | "sgd" | "hkd" | "thb" | "mxn" | "brl" | "zar" | "aed" | "jpy" | "krw" | "clp" | "vnd"

export type StripeProduct = Model<{
  id: UUID
  name: string
  description: Optional<string>
  active: Default<boolean, true>
  stripe_id: EditorReadOnly<Optional<string>>
}, {
  tableName: "stripe_products"
  label: "Product"
  labelPlural: "Products"
  access: { read: Public; create: Role<"service_role">; update: Role<"service_role">; delete: Role<"service_role"> }
  hooks: {
    beforeChange: { function: "stripe-product"; timeout: 10000 }
    beforeDelete: { function: "stripe-product"; timeout: 10000 }
  }
}>

export type StripePrice = Model<{
  id: UUID
  product: RelatedTo<StripeProduct, { required: true }>
  amount: Decimal<14, 2>
  currency: StripeCurrency
  every: "once" | "month" | "year"
  active: Default<boolean, true>
  stripe_id: EditorReadOnly<Optional<string>>
}, {
  tableName: "stripe_prices"
  label: "Price"
  labelPlural: "Prices"
  access: { read: Public; create: Role<"service_role">; update: Role<"service_role">; delete: Role<"service_role"> }
  hooks: {
    beforeChange: { function: "stripe-price"; timeout: 10000 }
    afterChange: { function: "stripe-price"; timeout: 10000 }
    beforeDelete: { function: "stripe-price"; timeout: 10000 }
  }
}>

export type StripeDiscount = Model<{
  id: UUID
  code: string
  percent_off: Optional<Decimal<5, 2>>
  amount_off: Optional<Decimal<14, 2>>
  currency: Optional<StripeCurrency>
  lasts: "once" | "months" | "forever"
  months: Optional<Int>
  product: RelatedTo<StripeProduct>
  ends_at: Optional<Timestamp>
  max_uses: Optional<Int>
  active: Default<boolean, true>
  stripe_id: EditorReadOnly<Optional<string>>
}, {
  tableName: "stripe_discounts"
  label: "Discount code"
  labelPlural: "Discount codes"
  access: { read: Role<"service_role">; create: Role<"service_role">; update: Role<"service_role">; delete: Role<"service_role"> }
  indexes: [{ name: "stripe_discounts_code"; fields: ["code"]; unique: true }]
  hooks: {
    beforeChange: { function: "stripe-discount"; timeout: 10000 }
    afterChange: { function: "stripe-discount"; timeout: 10000 }
    beforeDelete: { function: "stripe-discount"; timeout: 10000 }
  }
}>

export type StripeCustomer = Model<{
  id: UUID
  stripe_id: string
  user_id: SupatypeAuthUserId
}, {
  tableName: "stripe_customers"
  label: "Stripe customer"
  labelPlural: "Stripe customers"
  access: { read: Owner<"user_id">; create: Role<"service_role">; update: Role<"service_role">; delete: Role<"service_role"> }
  indexes: [
    { name: "stripe_customers_stripe_id"; fields: ["stripe_id"]; unique: true },
    { name: "stripe_customers_user_id"; fields: ["user_id"]; unique: true },
  ]
}>

export type StripeSubscription = Model<{
  id: UUID
  stripe_id: string
  status: string
  price: Optional<UUID>
  current_period_end: Optional<Timestamp>
  cancel_at_period_end: Default<boolean, false>
  user_id: Optional<SupatypeAuthUserId>
  test: Default<boolean, false>
  synced_at: Timestamp
}, {
  tableName: "stripe_subscriptions"
  label: "Subscription"
  labelPlural: "Subscriptions"
  access: { read: Owner<"user_id">; create: Role<"service_role">; update: Role<"service_role">; delete: Role<"service_role"> }
  indexes: [
    { name: "stripe_subscriptions_stripe_id"; fields: ["stripe_id"]; unique: true },
    { name: "stripe_subscriptions_user_id"; fields: ["user_id"] },
  ]
}>

export type StripeCheckoutSession = Model<{
  id: UUID
  stripe_id: string
  mode: string
  payment_status: string
  refunded: Default<boolean, false>
  disputed: Default<boolean, false>
  price: Optional<UUID>
  user_id: Optional<SupatypeAuthUserId>
  synced_at: Timestamp
}, {
  tableName: "stripe_checkout_sessions"
  label: "Checkout"
  labelPlural: "Checkouts"
  access: { read: Owner<"user_id">; create: Role<"service_role">; update: Role<"service_role">; delete: Role<"service_role"> }
  indexes: [
    { name: "stripe_checkout_sessions_stripe_id"; fields: ["stripe_id"]; unique: true },
    { name: "stripe_checkout_sessions_user_id"; fields: ["user_id"] },
  ]
}>

export type StripePayment = Model<{
  id: UUID
  stripe_id: string
  user_id: Optional<SupatypeAuthUserId>
  amount: Decimal<14, 2>
  currency: string
  kind: "one_off" | "subscription"
  price: Optional<UUID>
  paid_at: Timestamp
  imported: Default<boolean, false>
}, {
  tableName: "stripe_payments"
  label: "Payment"
  labelPlural: "Payments"
  access: { read: Owner<"user_id">; create: Role<"service_role">; update: Role<"service_role">; delete: Role<"service_role"> }
  indexes: [
    { name: "stripe_payments_stripe_id"; fields: ["stripe_id"]; unique: true },
    { name: "stripe_payments_user_id"; fields: ["user_id"] },
  ]
  hooks: { afterChange: "payment-succeeded" }
}>
