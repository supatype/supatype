import { createClient } from "@supatype/client"
import React from "react"
import { createRoot } from "react-dom/client"
import { ConsentApp } from "./ConsentApp.js"
import { loadConsentConfig, NO_ANON_KEY } from "./consentConfig.js"
import "./styles.css"

const root = document.getElementById("root")
if (root === null) throw new Error("The page has no #root to render into")

const { origin, pathname, search, host } = window.location

// The page is on the auth server's own origin, so `/auth/v1` is under it and nothing about the project
// is built in. The only thing it asks for is the app's name.
const client = createClient({ url: origin, anonKey: NO_ANON_KEY })

void loadConsentConfig({ pathname, host }).then(({ appName }) => {
  createRoot(root).render(
    <React.StrictMode>
      <ConsentApp client={client} page={{ origin, pathname, search }} appName={appName} />
    </React.StrictMode>,
  )
})
