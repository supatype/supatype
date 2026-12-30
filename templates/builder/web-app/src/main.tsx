import { SupatypeProvider } from "@supatype/react"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { models } from "../supatype/generated/models"
import { App } from "./App"
import { ErrorBoundary } from "./components/ErrorBoundary"
import { Toaster } from "./components/ui/toaster"
import { supatype } from "./supatype"
import "./index.css"

const root = document.getElementById("root")
if (root === null) throw new Error("index.html has no #root element")

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <SupatypeProvider client={supatype} models={models}>
        <App />
        <Toaster />
      </SupatypeProvider>
    </ErrorBoundary>
  </StrictMode>,
)
