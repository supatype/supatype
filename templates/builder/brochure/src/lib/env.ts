/** The project this site reads from. All three are public values, set when the site is built. */
export const env = {
  /** The address the site is published at, for canonical links, link previews and the sitemap. */
  siteUrl: import.meta.env.PUBLIC_SITE_URL ?? "",
  url: import.meta.env.PUBLIC_SUPATYPE_URL ?? "",
  anonKey: import.meta.env.PUBLIC_SUPATYPE_ANON_KEY ?? "",
  /** Where Studio is served, when it is not on the project's own address. */
  studioOrigin: import.meta.env.PUBLIC_SUPATYPE_STUDIO_ORIGIN ?? "",
}
