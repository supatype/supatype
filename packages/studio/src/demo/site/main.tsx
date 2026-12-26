import React from "react"
import { createRoot } from "react-dom/client"
import { SitePage } from "./SitePage.js"
import "./site.css"

// The entry of the sample site page (demo-site.html), which the demo frames in Page mode. It is a
// document of its own, so it carries a site's styles and none of Studio's.
const mountPoint = document.getElementById("root")
if (mountPoint === null) throw new Error("demo-site.html has no #root")
createRoot(mountPoint).render(<SitePage />)
