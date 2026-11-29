import { createClient } from "@supatype/client"
import React from "react"
import { createRoot } from "react-dom/client"
import { ConsentApp } from "./ConsentApp.js"
import "./styles.css"

// The address and anon key come from /supatype-env.js, which index.html loads from this origin
// before this file runs. Nothing about the project is built into the bundle.
const client = createClient({})
const root = document.getElementById("root")
if (root === null) throw new Error("The page has no #root to render into")

createRoot(root).render(
  <React.StrictMode>
    <ConsentApp client={client} search={window.location.search} host={window.location.host} />
  </React.StrictMode>,
)
