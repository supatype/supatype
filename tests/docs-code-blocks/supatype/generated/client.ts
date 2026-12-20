// What `supatype generate` writes as the reader's client module: it re-exports `@supatype/client` after
// registering the project's models, so a docs block can import it as `../supatype/generated/client`.
export * from "@supatype/client"
