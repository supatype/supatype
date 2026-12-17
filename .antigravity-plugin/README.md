# Supatype

Connect Google Antigravity to Supatype Cloud with the hosted Supatype platform MCP and the Supatype agent skill.

## What it includes

- **Supatype platform MCP** at `https://mcp.supatype.com/mcp`. Sign in with your Supatype Cloud account through OAuth. No API key, local CLI install or project setup is required.
- **Supatype skill.** Guidance for schema, CLI commands, the generated client, seeding, auth, storage, realtime, functions, Studio, self-hosting and production builds.

## What the agent can do

The platform MCP works with every project in the Supatype Cloud organisations you choose at sign-in:

- List organisations and projects, and read a project's details and environments.
- List models, describe a model's fields and access rules, and read records.
- Create, update and delete records, save drafts, publish and unpublish records, and create preview links.
- At the schema and code level, plan and apply schema changes, deploy and roll back functions, stage and publish static sites, manage Cloud site builds, read and update config-only environment settings, and review deploy plans.

Every project call runs with your own Studio role. Production schema, function and site changes wait for your approval in Studio. The agent cannot approve its own production plans.

The platform MCP does not create, pause or delete projects, change billing, or return project keys, database URLs or environment secrets.

## Prerequisites

- A Supatype Cloud account with access to at least one organisation and project. Supatype Cloud is in closed beta; request access at https://www.supatype.com/#cloud.
- Antigravity App, Antigravity CLI, Antigravity IDE, or Antigravity Remote Agents.

## Setup and sign-in

1. Install the plugin from the Antigravity Marketplace or enable it from the Customizations page.
2. When the Supatype MCP server connects, Antigravity opens your browser to the Supatype approval page.
3. Sign in with your Supatype Cloud account, choose the organisations the agent may use, and choose whether it may read only, change records, or change records, schema and code.
4. Return to Antigravity. You can check the connection in the MCP Servers section or with `/mcp` in the CLI.

Tokens last 10 minutes and renew automatically. Connecting again shows the approval page so choices are never reused without you seeing them.

## Example prompts

- "List my Supatype Cloud projects and describe the models in one project."
- "Show the latest records from a model in my project."
- "Plan a schema change for my staging environment and explain what it will do."

## Links

- Documentation: https://www.supatype.com/docs/mcp.html#platform
- Supatype CLI and MCP docs: https://www.supatype.com/docs/mcp.html
- Privacy policy: https://www.supatype.com/privacy
- Terms of service: https://www.supatype.com/terms
- Support: https://www.supatype.com/contact
