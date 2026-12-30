import { defineConfig } from "astro/config"

export default defineConfig({
  output: "static",
  // The dev server refuses a host name it was not given. A hosted preview gives its own in
  // __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS; do not turn the check off.
  server: { port: 4321 },
  devToolbar: { enabled: false },
})
