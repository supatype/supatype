import React from "react"
import { createRoot } from "react-dom/client"
import "../globals.css"
import { GalleyDemo } from "./GalleyDemo.js"
import { demoSiteLinks } from "./site-links.js"

// The entry of the standalone demo page (demo.html). A host site frames this page, so the demo's
// styles and its React stay out of the host's own.
const mountPoint = document.getElementById("root")
if (mountPoint === null) throw new Error("demo.html has no #root")
// A host that names its own pages (?home=&docs=&signup=) gets them in the demo's bar.
createRoot(mountPoint).render(<GalleyDemo site={demoSiteLinks(window.location.search)} />)
