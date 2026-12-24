import React from "react"
import { createRoot } from "react-dom/client"
import "../globals.css"
import { GalleyDemo } from "./GalleyDemo.js"

// The entry of the standalone demo page (demo.html). A host site frames this page, so the demo's
// styles and its React stay out of the host's own.
const mountPoint = document.getElementById("root")
if (mountPoint === null) throw new Error("demo.html has no #root")
createRoot(mountPoint).render(<GalleyDemo />)
