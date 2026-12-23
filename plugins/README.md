# Supatype plugin

This repo ships the **supatype** agent skill and the Supatype platform MCP as an installable plugin for Cursor, Grok Build, Claude Code, ChatGPT/Codex and Google Antigravity.

- Skill source: `skills/supatype/`
- Platform MCP: `mcp.json`, pointing at `https://mcp.supatype.com/mcp`
- Cursor and Grok Build manifest: `.cursor-plugin/plugin.json`
- Claude Code manifest: `.claude-plugin/plugin.json`, which defines the platform MCP itself because Claude Code does not read `mcp.json`
- Antigravity manifest: `.antigravity-plugin/plugin.json` (multi-provider layout, with `.antigravity-plugin/README.md` for the Marketplace detail view)
- Antigravity native MCP config: `mcp_config.json` at the repo root, pointing at `https://mcp.supatype.com/mcp`
- OpenAI ChatGPT and Codex plugin package source: `plugins/openai/` (ZIP that folder for upload at `https://platform.openai.com/plugins`)

Validate the manifests with `node scripts/check-plugin-manifests.mjs`.

## Test in Cursor (local)

1. Symlink this repo as a local plugin:

   ```bash
   mkdir -p ~/.cursor/plugins/local
   ln -sfn "$(pwd)" ~/.cursor/plugins/local/supatype
   ```

   On Windows (PowerShell):

   ```powershell
   New-Item -ItemType Directory -Force -Path "$env:USERPROFILE\.cursor\plugins\local" | Out-Null
   if (Test-Path "$env:USERPROFILE\.cursor\plugins\local\supatype") {
     Remove-Item "$env:USERPROFILE\.cursor\plugins\local\supatype" -Force -Recurse
   }
   New-Item -ItemType Junction -Path "$env:USERPROFILE\.cursor\plugins\local\supatype" -Target "C:\path\to\supatype"
   ```

   On Windows (Git Bash) or macOS/Linux:

   ```bash
   mkdir -p ~/.cursor/plugins/local
   ln -sfn "$(pwd)" ~/.cursor/plugins/local/supatype
   ```

2. **Developer: Reload Window** in Cursor (Command Palette).

3. Open **Settings → Rules** (or Plugins). Confirm the **supatype** skill and the `supatype` MCP server appear, and sign in to Supatype Cloud when the MCP server asks for OAuth.

4. In Agent chat, try: "Set up a new Supatype project called demo" and confirm the skill loads.

5. Remove when done:

   ```bash
   rm ~/.cursor/plugins/local/supatype   # or rmdir on Windows junction
   ```

**Alternative (project-only, no plugin manifest):**

```bash
npx --yes degit supatype/supatype/skills/supatype .cursor/skills/supatype
```

## Test in Claude Code (local)

From this repo root:

```bash
claude plugin validate .
```

Add the local marketplace:

```text
/plugin marketplace add .
/plugin install supatype@supatype
```

Verify the skill is listed:

```text
/plugin
```

Try a prompt: “Scaffold a Supatype project and explain the dev workflow.”

Remove:

```text
/plugin uninstall supatype@supatype
/plugin marketplace remove supatype
```

## Test in Antigravity (local)

From this repo root, on a machine with the Antigravity CLI (`agy`):

```bash
node scripts/validate-antigravity-plugin.mjs
```

If `agy` is not installed, install it first with `irm https://antigravity.google/cli/install.ps1 | iex` on Windows, or `curl -fsSL https://antigravity.google/cli/install.sh | bash` on macOS/Linux, then reopen the terminal. The script:

- runs `agy plugin validate . --strict --json` and fails on any error or unexpected warning;
- allows the one expected multi-tool warning on root `mcp.json` (Antigravity loads `mcp_config.json` instead; `mcp.json` is for the other plugin clients);
- runs `agy plugin install .` and verifies `agy plugin list --json` shows the enabled plugin with the `supatype` skill and MCP server.

Use `node scripts/validate-antigravity-plugin.mjs --validate-only` to validate without installing. `pnpm check:antigravity` runs the same script.

Then open Antigravity (App, CLI or IDE). Check **Customizations > Installed** for the Supatype plugin, the `supatype` skill and the `Supatype` MCP server, connect, and complete the Supatype Cloud sign-in when OAuth opens. Try a starter prompt or ask "List my Supatype projects."

- The plugin bundles the hosted platform MCP at `https://mcp.supatype.com/mcp`. The local developer MCP (`supatype mcp`) is separate and is not part of this plugin.
- Run `node scripts/check-plugin-manifests.mjs` as well; it checks the manifest fields, logo and MCP URLs without needing `agy`.

## Publish (after testing)

| Target | Action |
|--------|--------|
| **Cursor / Grok Build public** | Submit `https://github.com/supatype/supatype` at [cursor.com/marketplace/publish](https://cursor.com/marketplace/publish) |
| **Grok marketplace form** | Submit the MCP server at [grok.com/marketplace/submit-a-plugin](https://grok.com/marketplace/submit-a-plugin) |
| **Cursor team** | Settings → Plugins → Team Marketplaces → Import → paste GitHub repo URL |
| **Claude Code users** | `/plugin marketplace add supatype/supatype` then `/plugin install supatype@supatype` |
| **Claude community** | Submit via Claude Code plugin submission flow (see [Create plugins](https://code.claude.com/docs/en/plugins)) |
| **Antigravity Marketplace and MCP Store** | Validate with `agy plugin validate --strict .`, then submit through the [Antigravity Marketplace partner intake form](https://forms.gle/2EX5RFYPoJe1UgxR9). After approval the partner deep link is `antigravity://plugin/supatype?marketplace=antigravity-plugins-partners` |

Commit and push only after local testing passes.
