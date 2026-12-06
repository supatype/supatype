import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { SupatypeProvider } from "@supatype/react"
import { AutoForm, AutoTable } from "@supatype/react/auto"
import { Surface } from "@supatype/ui"
import { models } from "../supatype/generated/models"
import { supatype } from "./supatype"
import "./index.css"

const root = document.getElementById("root")
if (root === null) throw new Error("index.html has no #root")

createRoot(root).render(
  <StrictMode>
    <SupatypeProvider client={supatype} models={models}>
      <Surface role="main" className="mx-auto grid max-w-2xl gap-8 p-6">
        <AutoTable model="post" live />
        <AutoForm model="post" />
      </Surface>
    </SupatypeProvider>
  </StrictMode>,
)
