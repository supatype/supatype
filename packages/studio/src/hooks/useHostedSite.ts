import { usePlatform } from "./usePlatform.js"
import { useStaticSiteHost } from "../lib/static-site-host.js"

/**
 * The address of the site this project is hosted on, or null when it serves none or that is not known
 * yet. A host describes the production site only, so any other environment has no answer here.
 */
export function useHostedSite(): string | null {
  const { environment } = usePlatform()
  // A host is a stable object, so whether there is one never changes between renders.
  const data = useStaticSiteHost()?.useOverview().data
  const isProduction = environment === undefined || environment === "production"
  return isProduction && data?.serving === true ? data.address : null
}
