/** What the key must be allowed to do. `path` is where each is tried before the key is kept. */
export interface Permission {
  /** As Stripe's page for making a key lists it. */
  name: string
  level: "Read" | "Write"
  path: string
}

const write = (name: string, path: string): Permission => ({ name, level: "Write", path })
const read = (name: string, path: string): Permission => ({ name, level: "Read", path })

/** Writing to one of these allows reading it too. */
export const PERMISSIONS: readonly Permission[] = [
  write("Products", "products"),
  write("Prices", "prices"),
  write("Coupons", "coupons"),
  write("Promotion Codes", "promotion_codes"),
  write("Customers", "customers"),
  write("Checkout Sessions", "checkout/sessions"),
  write("Customer portal", "billing_portal/sessions"),
  write("Webhook Endpoints, Event Destinations", "webhook_endpoints"),
  read("Subscriptions", "subscriptions"),
  read("Invoices", "invoices"),
  read("PaymentIntents", "payment_intents"),
  read("Charges and Refunds", "charges"),
  read("Disputes", "disputes"),
  read("Events", "events"),
]
