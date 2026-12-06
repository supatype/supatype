# Auto parts

One model, and a table and a form for it from two lines:

```tsx
<AutoTable model="post" />
<AutoForm model="post" />
```

Both come from `@supatype/react/auto`. They read the labels, input types and rules of the `Post`
model from `supatype/generated/models.ts`, which `supatype generate` writes, so there is no
other code to write. See [Forms and tables](https://www.supatype.com/docs/forms-and-tables.html).

## What is in it

- `schema/index.ts`: `Post`, readable and writable by anyone, so there is no sign-in
- `src/main.tsx`: the provider, the table and the form
- `src/index.css`: Tailwind 4, with `@source` lines for the two packages whose classes the parts use

## Running it

Running this outside the repo? See [Running an example](../README.md#running-an-example).

From the monorepo root:

```bash
pnpm install
pnpm build                               # the CLI and the libraries run from their dist/

cd examples/auto-parts
echo "JWT_SECRET=$(openssl rand -base64 48)" > .env
pnpm exec supatype keys                  # mints ANON_KEY and SERVICE_ROLE_KEY into .env
pnpm build                               # this example's own `vite build` into ./dist
pnpm dev                                 # the stack, serving ./dist at /, and the schema pushed
```

Open `http://localhost:18473/`. Add a post with the form and it appears in the table.

Outside the repo, replace each `workspace:*` in `package.json` with the release you want, as described there.
