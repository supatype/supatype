# @supatype/stripe

Take one-off and subscription payments on Stripe's own page. Products, prices and discount codes are
edited in Studio, which is in charge: saving one updates Stripe. Stripe's webhooks are saved into
ordinary tables, so your access rules can unlock things for people who paid.

## Set up

```sh
npm install @supatype/stripe
```

`schema/index.ts`:

```ts
export * from "@supatype/stripe/schema"
```

`integrations/stripe/index.ts`:

```ts
import { stripe } from "@supatype/stripe"

export default stripe()
```

Then run `supatype push`. On a server, also run `supatype functions deploy`: the checkout and billing
page functions are not live there until you do.

### Connect Stripe

Open **Integrations** in Studio, choose Stripe, paste a restricted key and give the address of your site.
Studio lists what the key must be allowed to do, and names anything that is missing. The key is checked first,
then stored encrypted. Keys are only kept when your database's encryption is on.

Connecting does the rest for you:

- Stripe is told where to send its messages. There is no webhook to set up.
- Products and prices you already have in Stripe are copied into Studio, and so are your subscriptions, orders,
  paid invoices, and the customers whose `user_id` metadata is the id of one of your users.
- Every night, anything that was missed is copied in and Stripe is made to match Studio again.

Use a key from a Stripe sandbox while you try things out. When you later connect a live key, your products,
prices and discount codes are made again in the live account, and test purchases stop unlocking things.

Give each project a Stripe account of its own. Two projects on one account would change each other's prices, take
each other's discount codes and hear of each other's sales. A live key is refused when its account already sends
messages to another Supatype project, and a test key is taken with a warning. One Stripe login can hold many
accounts.

Going over to another live account ends access for people who subscribed through the old one, while the old account
goes on charging them. End those subscriptions in Stripe first. Studio says so before you replace or disconnect a
live key. A new key for the same account changes nothing.

On a laptop Stripe cannot reach your project. Run the `stripe listen` command that Studio shows, and paste the
`whsec_` secret it prints beside the key. Without it, payments are copied in once a day.

### Your site address

Buyers are only ever sent back to the address you gave, such as `https://shop.example.com`. When Supatype hosts
your site, the box is filled in for you. To change it later, open Stripe under **Integrations** and choose
**Change** beside it. The key stays as it is. Each environment has its own connection, so a staging copy has an
address of its own.

### What the key needs

| Permission | Level | Used for |
|---|---|---|
| Products | Write | Saving and archiving products |
| Prices | Write | Making and retiring prices |
| Coupons | Write | Making discounts |
| Promotion Codes | Write | Making discount codes, switching them on and off, reading their uses |
| Customers | Write | One customer for each user |
| Checkout Sessions | Write | Opening a checkout, and reading it back |
| Customer portal | Write | Opening the billing page |
| Webhook Endpoints, Event Destinations | Write | Having Stripe send its messages to your project |
| Subscriptions | Read | Saving a subscription |
| Invoices | Read | Recording a subscription payment |
| PaymentIntents | Read | Reading a one-off payment |
| Charges and Refunds | Read | Noticing a full refund |
| Disputes | Read | Noticing a chargeback |
| Events | Read | Finding what was missed |

### Without Studio

Set `STRIPE_SECRET_KEY` and `SITE_ADDRESS` with your functions' values, in `functions/.env.local` or with
`supatype functions env set`, and `STRIPE_WEBHOOK_SECRET` with the integration's secrets. `SITE_URL` is used when
`SITE_ADDRESS` is not set. You then make the webhook in Stripe yourself, nothing is copied in, and there is no
nightly check. A key connected in Studio, and the address beside it, are used in place of these.

## Take a payment

Import the client module once, before you create your client:

```ts
import "@supatype/stripe/client"

const { data, error } = await supatype.stripe.checkout({ price: priceId, successPath: "/thanks" })
if (data) location.assign(data.url)

await supatype.stripe.portal({ returnPath: "/account" })
```

`price` is the id of a row in `stripe_prices`. `quantity` is 1 to 99. The user must be signed in. The
browser never names an amount.

## Unlock something

**Always check what was bought.** A rule that only asks "has this person paid?" lets the cheapest thing you
sell unlock everything. `price` is the `id` of a row in `stripe_prices`. It stays the same when you change the
price's amount, so people who paid the old amount keep what they bought.

```ts
type Subscribed = Exists<Rows<"stripe_subscriptions", "id", All<[
  Eq<"user_id", AuthUid>,
  Any<[Eq<"price", Literal<"id-of-the-monthly-price">>, Eq<"price", Literal<"id-of-the-yearly-price">>]>,
  In<"status", Values<["active", "trialing"]>>,
  Gt<"current_period_end", Ago<3, "days">>
]>>>
```

The last line matters: if Stripe's message about a cancellation is ever lost, access still ends a few days
after the period that was paid for.

For a one-off purchase:

```ts
type Bought = Exists<Rows<"stripe_checkout_sessions", "id", All<[
  Eq<"user_id", AuthUid>,
  Eq<"price", Literal<"id-of-the-course-price">>,
  In<"mode", Values<["payment"]>>,
  In<"payment_status", Values<["paid", "no_payment_required"]>>,
  Eq<"refunded", false>,
  Eq<"disputed", false>
]>>>
```

A subscription's checkout also counts as paid, so the `mode` check matters. A part refund leaves
`refunded` false.

`disputed` is true while the buyer's bank holds money it took back from you, for all of the order or part
of it. It is false again if you win. A bank that is only asking a question has taken nothing, so it stays
false. It is about one-off orders: a disputed subscription payment changes nothing by itself, so cancel the
subscription in Stripe if it should end.

`price` is empty for something bought through a price that was not made in Studio.

## Run your code after a payment

`hooks/payment-succeeded/index.ts` is written into your project once and is yours. It runs for each row
added to `stripe_payments`: a one-off order (free ones included) or a subscription invoice that took
money. Delivery is at least once, so pass `payment.id` as the idempotency key to outside services.

## Other Stripe messages

```ts
export default stripe({ handlers: { "invoice.payment_failed": "email-about-failed-card" } })
```

The types the package saves itself cannot be given a handler. Put a hook on the table instead.

## What is copied in

- Prices charged once, monthly or yearly, for a fixed amount in a currency offered here. Others are left alone.
- A product or price that another Supatype project made in the same Stripe account is left alone.
- Discount codes are not copied in. Make them in Studio.
- Subscriptions and orders belong to a user only when Stripe holds that user's id, as `user_id` in the
  metadata. Nobody is matched by email, because an email address can be claimed by someone else.
- A payment from before you connected has `imported` set, so your payment hook can leave it out.

## Good to know

- A change made with plain SQL does not run hooks before it, so Stripe is not told.
- A discount code is switched on just after it is saved, not before.
- Editing a code that has been used leaves only the uses that remain under its limit.
- A product with prices or discount codes cannot be deleted until they are. Turn it off instead.
- While a discount code is being made again in another account, its uses start from zero.
- Messages with your own handlers are not part of the nightly check. Stripe itself tries those for three days.
- Currencies with three decimal places are not offered.
- Current subscribers keep the old amount when you change a price.
