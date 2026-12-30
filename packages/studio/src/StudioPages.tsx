import React from "react"
import { Navigate, Outlet, Route, Routes } from "react-router-dom"
import { ContentNav } from "./components/ContentNav.js"
import { EmptyState } from "./components/EmptyState.js"
import { RoleGate } from "./components/RoleGate.js"
import { useAdminConfig } from "./hooks/useAdminConfig.js"
import { StaysInPage } from "./hooks/useImmersive.js"
import { PlacesContext, usePlace } from "./hooks/usePlaces.js"
import { FUNCTIONS, PROJECT_USERS } from "./lib/page-roles.js"
import { CollectionCreateRoute, CollectionListRoute, CollectionRecordRoute, GlobalRoute } from "./views/content-routes.js"
import { DataExplorer } from "./views/DataExplorer.js"
import { EdgeFunctions } from "./views/EdgeFunctions.js"
import { UsersView } from "./views/auth/UsersView.js"

/** The first thing to edit, or a plain word when the project keeps nothing yet. */
function FirstContent(): React.ReactElement {
  const { models, globals } = useAdminConfig()
  const place = usePlace()
  const first = models[0] !== undefined ? `/models/${models[0].name}` : globals[0] !== undefined ? `/models/globals/${globals[0].name}` : undefined
  if (first !== undefined) return <Navigate to={place(first)} replace />
  return <EmptyState title="Nothing to edit yet" description="What this project keeps will be listed here, ready to change." />
}

function ContentPages(): React.ReactElement {
  return <><ContentNav /><Outlet /></>
}

/** An editor fills the page to its edges, over the padding Studio gives a page. */
function EditorPage(): React.ReactElement {
  return <div className="-m-6 flex h-[calc(100%+3rem)] min-h-0 flex-col"><Outlet /></div>
}

/**
 * Studio's content, data, users and functions pages, shown inside a host's own page at `base`: at
 * `<base>/content`, `<base>/data`, `<base>/users` and `<base>/functions`. The host's route has to match
 * what follows `base` too ("app/*"). Links between these pages stay inside the host's page. The pages for
 * developers (a model's schema, rules and API) are not here, and an editor leaves Studio's menus on screen.
 */
export function StudioPages({ base }: { base: string }): React.ReactElement {
  return (
    <PlacesContext.Provider value={base}>
      <StaysInPage>
        <Routes>
          <Route path="content" element={<ContentPages />}>
            <Route index element={<FirstContent />} />
            <Route path="globals" element={<FirstContent />} />
            <Route path=":model" element={<CollectionListRoute />} />
            <Route element={<EditorPage />}>
              <Route path="globals/:name" element={<GlobalRoute />} />
              <Route path=":model/create" element={<CollectionCreateRoute />} />
              <Route path=":model/*" element={<CollectionRecordRoute />} />
            </Route>
          </Route>
          <Route path="data" element={<DataExplorer />} />
          <Route path="users" element={<RoleGate {...PROJECT_USERS}><UsersView /></RoleGate>} />
          <Route path="functions/:functionSlug?/:tab?" element={<RoleGate {...FUNCTIONS}><EdgeFunctions /></RoleGate>} />
          <Route path="*" element={<Navigate to={base} replace />} />
        </Routes>
      </StaysInPage>
    </PlacesContext.Provider>
  )
}
