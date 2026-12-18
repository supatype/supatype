/**
 * Environment names the CLI knows by shape. `production`, `staging` and `preview` are made with
 * `supatype envs create`. `pr-<n>` is a PR preview, which only the GitHub App makes, so the CLI
 * lists it and reads it like any other environment but never creates one.
 */
const PR_PREVIEW_NAME = /^pr-[1-9][0-9]{0,8}$/

/** True for `pr-<n>`, the name Cloud gives the preview of pull request n. */
export function isPrPreviewEnvironment(name: string): boolean {
  return PR_PREVIEW_NAME.test(name)
}

/** Said when someone asks `envs create` for a `pr-<n>` environment. */
export const PR_PREVIEWS_FROM_GITHUB =
  "PR previews are made by the Supatype GitHub App when a pull request opens, so they cannot be created here. " +
  "Connect the repository in Studio and open a pull request."
