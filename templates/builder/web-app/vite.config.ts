import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Vite refuses a host name it was not given. A hosted preview gives its own in
  // __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS; do not turn the check off.
  server: { port: 5173 },
})
