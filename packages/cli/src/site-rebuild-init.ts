/**
 * `supatype site rebuild init github`: the workflow a content change starts. GitHub's
 * `repository_dispatch` carries Supatype's `rebuildId` in its payload, and the deploy step passes it
 * on (`SUPATYPE_REBUILD_ID`) so the platform can tell which rebuild this deploy answers.
 *
 * Runs of the same workflow share one concurrency group and the newer cancels the older: two edits a
 * minute apart need one deploy of the later content, not two in a row.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { DEFAULT_SITE_REBUILD_EVENT } from "./site-rebuild-config.js"

/** Where the workflow is written, relative to the project root (the repository root). */
export const WORKFLOW_PATH = ".github/workflows/supatype-content.yml"

const INSTALL: ReadonlyArray<{ lockfile: string; command: string; setup?: string }> = [
  { lockfile: "pnpm-lock.yaml", command: "pnpm install --frozen-lockfile", setup: "      - uses: pnpm/action-setup@v4\n" },
  { lockfile: "yarn.lock", command: "yarn install --frozen-lockfile" },
  { lockfile: "package-lock.json", command: "npm ci" },
]

/** The install step for the lockfile the project has; `npm install` when it has none. */
function installFor(cwd: string): { command: string; setup: string } {
  const found = INSTALL.find((entry) => existsSync(join(cwd, entry.lockfile)))
  return { command: found?.command ?? "npm install", setup: found?.setup ?? "" }
}

/** The workflow's text for a repository dispatch of `event`. */
export function workflowText(event: string, install: { command: string; setup: string }): string {
  return `# Written by \`supatype site rebuild init github\`. Rebuilds and deploys the site when content changes.
name: Supatype content rebuild

on:
  repository_dispatch:
    types: [${event}]
  workflow_dispatch:

# A newer rebuild replaces one still running: the later content is the one worth deploying.
concurrency:
  group: supatype-content
  cancel-in-progress: true

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
${install.setup}      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: ${install.command}
      - name: Deploy the site
        run: |
          npx supatype link --project "\${{ vars.SUPATYPE_PROJECT }}" --env production
          npx supatype deploy --app-only
        env:
          SUPATYPE_ACCESS_TOKEN: \${{ secrets.SUPATYPE_ACCESS_TOKEN }}
          # The rebuild this run answers. Empty when the workflow is run by hand.
          SUPATYPE_REBUILD_ID: \${{ github.event.client_payload.rebuildId }}
`
}

/** What writing the workflow did. */
export type InitResult = { written: string } | { refused: string }

/**
 * Write the workflow under `cwd`. An existing file is kept unless `force`, since it may hold changes the
 * person made; the refusal says so.
 */
export function initGithubWorkflow(cwd: string, opts: { event?: string | undefined; force?: boolean | undefined }): InitResult {
  const file = join(cwd, WORKFLOW_PATH)
  if (existsSync(file) && opts.force !== true) return { refused: `${WORKFLOW_PATH} already exists. Run with --force to replace it.` }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, workflowText(opts.event ?? DEFAULT_SITE_REBUILD_EVENT, installFor(cwd)), "utf8")
  return { written: WORKFLOW_PATH }
}
