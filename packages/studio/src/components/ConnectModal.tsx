import React, { useState } from "react"
import { cn } from "../lib/utils.js"
import { SlidePanel } from "./SlidePanel.js"
import { Badge, Button, Select, Tabs, type TabItem } from "./ui.js"
import { useCopyToClipboard } from "../hooks/useCopyToClipboard.js"
import { ConnectionStringPanel } from "./database/ConnectionStringPanel.js"
import { IconCheck, IconCopy } from "./icons.js"
import { useConnection } from "../hooks/useConnection.js"
import { resolveConnection, type ResolvedConnection } from "../lib/resolve-connection.js"
import { mcpAddresses, mcpSnippets } from "../lib/mcp-addresses.js"

type Tab = "sdk" | "direct" | "mcp" | "app-mcp"
type Framework = "nextjs" | "react" | "vue" | "svelte" | "solid" | "vanilla"
type NextVariant = "app-router" | "app-router-ssr" | "pages-router" | "pages-router-ssr"

const NEXT_VARIANTS: Array<{ id: NextVariant; label: string }> = [
  { id: "app-router",     label: "App Router"       },
  { id: "app-router-ssr", label: "App Router, SSR"  },
  { id: "pages-router",   label: "Pages Router"      },
  { id: "pages-router-ssr", label: "Pages Router, SSR" },
]

function isSSR(v: NextVariant): boolean {
  return v === "app-router-ssr" || v === "pages-router-ssr"
}

/** A value as a single-quoted JS string. */
function quoted(value: string): string {
  return `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`
}

interface ConnectModalProps {
  open: boolean
  onClose: () => void
}

function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const { copied, copy } = useCopyToClipboard()
  return (
    <Button type="button" size="xs" variant="ghost" className="shrink-0" onClick={() => copy(text)} aria-label="Copy to clipboard">
      {copied ? <IconCheck /> : <IconCopy />}
      {copied ? "Copied!" : label}
    </Button>
  )
}

function CodeBlock({ code, filename }: { code: string; filename?: string }) {
  return (
    <div className="rounded-lg border border-border overflow-hidden text-xs font-mono">
      <div className="flex items-center justify-between px-3 py-1.5 bg-secondary/40 border-b border-border">
        <span className="text-muted-foreground truncate">{filename ?? "snippet"}</span>
        <CopyButton text={code} />
      </div>
      <pre className="p-4 overflow-x-auto text-foreground/85 leading-relaxed bg-canvas whitespace-pre">
        {code}
      </pre>
    </div>
  )
}

function Step({ n, title, children, last }: { n: number; title: string; children: React.ReactNode; last?: boolean }) {
  return (
    <div className="flex gap-3">
      <div className="flex flex-col items-center shrink-0 pt-0.5">
        <span className="flex items-center justify-center w-5 h-5 rounded-full border border-border text-[11px] text-muted-foreground font-medium shrink-0">
          {n}
        </span>
        {!last && <div className="w-px flex-1 bg-border/60 mt-2" />}
      </div>
      <div className={cn("flex-1 min-w-0", last ? "pb-0" : "pb-5")}>
        <p className="text-sm font-medium text-foreground mb-2.5">{title}</p>
        <div className="space-y-2">{children}</div>
      </div>
    </div>
  )
}

// ── Tab definitions ───────────────────────────────────────────────────────────

/**
 * A tab carries at most one badge, because they share the one slot above the label.
 *
 * Everything that differs between the two kinds lives here rather than in the render, so adding a
 * third is an entry in this table and not another branch in a ternary.
 *
 * `onlyWhenActive` is the difference that matters: "Recommended" is reassurance, so it is shown to
 * someone already on that tab and faded out otherwise. "Soon" has to be legible from the
 * unselected state, since its whole job is to say the tab holds nothing to follow yet.
 */
const TAB_BADGES = {
  recommended: {
    label: "Recommended",
    className: "text-primary bg-primary/15 border-primary/30 transition-opacity",
    onlyWhenActive: true,
  },
  soon: {
    label: "Soon",
    className: "bg-secondary text-muted-foreground",
    onlyWhenActive: false,
  },
} as const

type TabBadge = keyof typeof TAB_BADGES

const TABS: Array<{ id: Tab; label: string; subtitle: string; icon: React.ReactElement; badge?: TabBadge }> = [
  {
    id: "sdk",
    label: "SDK",
    subtitle: "Client library",
    badge: "recommended",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="16 18 22 12 16 6" /><polyline points="8 6 2 12 8 18" />
      </svg>
    ),
  },
  {
    id: "direct",
    label: "Direct",
    subtitle: "Connection string",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M3 5v6c0 1.7 4 3 9 3s9-1.3 9-3V5" /><path d="M3 11v6c0 1.7 4 3 9 3s9-1.3 9-3v-6" />
      </svg>
    ),
  },
  {
    id: "mcp",
    label: "Studio MCP",
    subtitle: "For your team",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 2L2 7l10 5 10-5-10-5z" /><path d="M2 17l10 5 10-5" /><path d="M2 12l10 5 10-5" />
      </svg>
    ),
  },
  {
    id: "app-mcp",
    label: "Your users",
    subtitle: "App MCP",
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
]

const FRAMEWORKS: Array<{ id: Framework; label: string }> = [
  { id: "nextjs",  label: "Next.js"    },
  { id: "react",   label: "React"      },
  { id: "vue",     label: "Vue"        },
  { id: "svelte",  label: "Svelte"     },
  { id: "solid",   label: "Solid"      },
  { id: "vanilla", label: "JavaScript" },
]

// ── Snippet generators ────────────────────────────────────────────────────────

function getClientFile(fw: Framework, variant: NextVariant, conn: ResolvedConnection): { filename: string; code: string } {
  const ssr = fw === "nextjs" && isSSR(variant)
  const isAppRouter = variant === "app-router-ssr"

  if (ssr && isAppRouter) {
    return {
      filename: "utils/supatype-server.ts",
      code: `import { createServerClient } from '@supatype/ssr'
import { cookies } from 'next/headers'
import type { Database } from './types/supatype'

// For Server Components, which cannot write cookies. Without setAll the client never refreshes
// the session: a refresh would spend the browser's refresh token and the browser would never get
// the new one. In a Route Handler or Server Action, add setAll and write each cookie with
// cookieStore.set(name, value, options ?? {}).
export async function createSupatypeClient() {
  const cookieStore = await cookies()
  return createServerClient<Database>(
    process.env.SUPATYPE_URL!,
    process.env.SUPATYPE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll() },
      },
    },
  )
}`,
    }
  }

  if (ssr) {
    // pages-router-ssr: no separate util, client created inline in getServerSideProps
    return {
      filename: "utils/supatype-server.ts",
      code: `import { createServerClient } from '@supatype/ssr'
import type { Database } from './types/supatype'
import type { IncomingMessage, ServerResponse } from 'http'

export function createSupatypeClient(req: IncomingMessage, res: ServerResponse) {
  return createServerClient<Database>(
    process.env.SUPATYPE_URL!,
    process.env.SUPATYPE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return Object.entries(req.cookies ?? {}).map(([name, value]) => ({
            name, value: value ?? '',
          }))
        },
        setAll(toSet) {
          res.setHeader('Set-Cookie', toSet.map(({ name, value, options }) => [
            \`\${name}=\${encodeURIComponent(value)}\`,
            \`Path=\${options?.path ?? '/'}\`,
            options?.maxAge !== undefined ? \`Max-Age=\${options.maxAge}\` : '',
            options?.sameSite ? \`SameSite=\${options.sameSite}\` : '',
            options?.httpOnly ? 'HttpOnly' : '',
            options?.secure  ? 'Secure'   : '',
          ].filter(Boolean).join('; ')))
        },
      },
    },
  )
}`,
    }
  }

  const envPrefix = fw === "react" ? "process.env.NEXT_PUBLIC_"
    : (fw === "vue" || fw === "svelte" || fw === "solid") ? "import.meta.env.VITE_"
    : fw === "nextjs" ? "process.env.NEXT_PUBLIC_"
    : ""
  const urlEnv = fw === "vanilla" ? quoted(conn.url)     : `${envPrefix}SUPATYPE_URL!`
  const keyEnv = fw === "vanilla" ? quoted(conn.anonKey) : `${envPrefix}SUPATYPE_ANON_KEY!`

  // The createClient the CLI generates, which knows the project's types and which models keep
  // drafts. The bare one from @supatype/client does not, so drafts and RPC names lose their types.
  const svelte = fw === "svelte"
  return {
    filename: svelte ? "src/lib/supatype.ts" : "utils/supatype.ts",
    code: `import { createClient } from '${svelte ? "../.." : ".."}/supatype/generated/client'

export const supatype = createClient({
  url: ${urlEnv},
  anonKey: ${keyEnv},
})`,
  }
}

function getEnvFile(fw: Framework, variant: NextVariant, conn: ResolvedConnection): string {
  const ssr = fw === "nextjs" && isSSR(variant)
  const prefix = fw === "react" ? "NEXT_PUBLIC_"
    : (fw === "vue" || fw === "svelte" || fw === "solid") ? "VITE_"
    : fw === "vanilla" ? ""
    : fw === "nextjs" && ssr ? ""
    : "NEXT_PUBLIC_"
  const lines = `${prefix}SUPATYPE_URL=${conn.url}\n${prefix}SUPATYPE_ANON_KEY=${conn.anonKey}`
  return conn.resolved ? lines : `# Replace the YOUR_ values with your project's API URL and anon key.\n${lines}`
}

function getProviderSetup(fw: Framework, variant: NextVariant): { filename: string; code: string } | null {
  if (isSSR(variant)) return null  // SSR variants don't need a client-side provider
  if (fw === "nextjs" && variant === "app-router") {
    return {
      filename: "app/providers.tsx",
      code: `'use client'
import { SupatypeProvider } from '@supatype/react'
import { supatype } from '@/utils/supatype'

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <SupatypeProvider client={supatype}>
      {children}
    </SupatypeProvider>
  )
}`,
    }
  }
  if (fw === "nextjs" && variant === "pages-router") {
    return {
      filename: "pages/_app.tsx",
      code: `import { SupatypeProvider } from '@supatype/react'
import { supatype } from '../utils/supatype'
import type { AppProps } from 'next/app'

export default function App({ Component, pageProps }: AppProps) {
  return (
    <SupatypeProvider client={supatype}>
      <Component {...pageProps} />
    </SupatypeProvider>
  )
}`,
    }
  }
  if (fw === "react") {
    return {
      filename: "src/main.tsx",
      code: `import ReactDOM from 'react-dom/client'
import { SupatypeProvider } from '@supatype/react'
import { supatype } from './utils/supatype'
import App from './App'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <SupatypeProvider client={supatype}>
    <App />
  </SupatypeProvider>
)`,
    }
  }
  return null
}

function getUsageSnippet(fw: Framework, variant: NextVariant, conn: ResolvedConnection): { filename: string; code: string } {
  if (fw === "nextjs" && variant === "app-router") {
    return {
      filename: "app/page.tsx",
      code: `'use client'
import { useQuery } from '@supatype/react'

export default function Page() {
  const { data, loading } = useQuery('posts', {
    order: [{ field: 'created_at', direction: 'desc' }],
    limit: 10,
  })

  if (loading) return <p>Loading…</p>
  return (
    <ul>
      {data?.map(post => <li key={post.id}>{post.title}</li>)}
    </ul>
  )
}`,
    }
  }
  if (fw === "nextjs" && variant === "app-router-ssr") {
    return {
      filename: "app/page.tsx",
      code: `import { createSupatypeClient } from '@/utils/supatype-server'

// This is a React Server Component, no 'use client' needed
export default async function Page() {
  const supatype = await createSupatypeClient()
  const { data } = await supatype
    .from('posts')
    .select()
    .order('created_at', { ascending: false })
    .limit(10)

  return (
    <ul>
      {data?.map(post => <li key={post.id}>{post.title}</li>)}
    </ul>
  )
}`,
    }
  }
  if (fw === "nextjs" && variant === "pages-router") {
    return {
      filename: "pages/index.tsx",
      code: `import { useQuery } from '@supatype/react'

export default function Home() {
  const { data, loading } = useQuery('posts')
  if (loading) return <p>Loading…</p>
  return (
    <ul>
      {data?.map(post => <li key={post.id}>{post.title}</li>)}
    </ul>
  )
}`,
    }
  }
  if (fw === "nextjs" && variant === "pages-router-ssr") {
    return {
      filename: "pages/index.tsx",
      code: `import { createSupatypeClient } from '../utils/supatype-server'
import type { GetServerSideProps, InferGetServerSidePropsType } from 'next'

type Post = { id: string; title: string }

export const getServerSideProps: GetServerSideProps<{ posts: Post[] }> = async ({ req, res }) => {
  const supatype = createSupatypeClient(req, res)
  const { data } = await supatype.from('posts').select()
  return { props: { posts: data ?? [] } }
}

export default function Home({
  posts,
}: InferGetServerSidePropsType<typeof getServerSideProps>) {
  return (
    <ul>
      {posts.map(post => <li key={post.id}>{post.title}</li>)}
    </ul>
  )
}`,
    }
  }
  if (fw === "react") {
    return {
      filename: "src/Posts.tsx",
      code: `import { useQuery } from '@supatype/react'

export function Posts() {
  const { data, loading } = useQuery('posts')
  if (loading) return <p>Loading…</p>
  return (
    <ul>
      {data?.map(post => <li key={post.id}>{post.title}</li>)}
    </ul>
  )
}`,
    }
  }
  if (fw === "vue") {
    return {
      filename: "src/Posts.vue",
      code: `<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { supatype } from '@/utils/supatype'

const posts = ref<Array<{ id: string; title: string }>>([])
onMounted(async () => {
  const { data } = await supatype.from('posts').select()
  if (data) posts.value = data
})
</script>

<template>
  <ul>
    <li v-for="post in posts" :key="post.id">{{ post.title }}</li>
  </ul>
</template>`,
    }
  }
  if (fw === "svelte") {
    return {
      filename: "src/routes/+page.svelte",
      code: `<script lang="ts">
  import { supatype } from '$lib/supatype'
  let posts: Array<{ id: string; title: string }> = []
  async function load() {
    const { data } = await supatype.from('posts').select()
    if (data) posts = data
  }
  load()
</script>

<ul>
  {#each posts as post}
    <li>{post.title}</li>
  {/each}
</ul>`,
    }
  }
  if (fw === "solid") {
    return {
      filename: "src/Posts.tsx",
      code: `import { createResource, For } from 'solid-js'
import { supatype } from './utils/supatype'

export function Posts() {
  const [posts] = createResource(async () => {
    const { data } = await supatype.from('posts').select()
    return data ?? []
  })
  return (
    <ul>
      <For each={posts()}>{post => <li>{post.title}</li>}</For>
    </ul>
  )
}`,
    }
  }
  return {
    filename: "main.js",
    code: `import { createClient } from './supatype/generated/client'

const supatype = createClient({
  url: ${quoted(conn.url)},
  anonKey: ${quoted(conn.anonKey)},
})

const { data } = await supatype.from('posts').select()
console.log(data)`,
  }
}

function getAgentPrompt(fw: Framework, variant: NextVariant, conn: ResolvedConnection): string {
  const ssr = fw === "nextjs" && isSSR(variant)
  const useHooks = (fw === "nextjs" || fw === "react") && !ssr
  const variantLabel = fw === "nextjs"
    ? NEXT_VARIANTS.find(v => v.id === variant)?.label ?? variant
    : fw
  return `I'm building a ${fw === "nextjs" ? `Next.js (${variantLabel})` : fw} app with Supatype as the backend.

Install packages:
npm install @supatype/client${useHooks ? " @supatype/react" : ""}

Set env vars in .env.local:
${getEnvFile(fw, variant, conn)}

Create ${getClientFile(fw, variant, conn).filename}:
${getClientFile(fw, variant, conn).code}

${useHooks ? "Wrap the app in <SupatypeProvider client={supatype}> from @supatype/react.\n\nUse useQuery / useMutation hooks for data access." : ssr ? "Create a server client per-request using createSupatypeClient(). Fetch data directly in server components or getServerSideProps." : "Use the client directly: supatype.from('table').select()"}`
}

// ── Tab content panels ────────────────────────────────────────────────────────

interface SdkContentProps {
  connection: ResolvedConnection
  framework: Framework
  setFramework: (f: Framework) => void
  variant: NextVariant
  setVariant: (v: NextVariant) => void
}

function SdkContent({ connection, framework, setFramework, variant, setVariant }: SdkContentProps) {
  const ssr         = framework === "nextjs" && isSSR(variant)
  const useHooks    = (framework === "nextjs" || framework === "react") && !ssr
  const installCmd  = `npm install @supatype/client${ssr ? " @supatype/ssr" : useHooks ? " @supatype/react" : ""}`
  const { filename: clientFilename, code: clientFileCode } = getClientFile(framework, variant, connection)
  const providerSetup = getProviderSetup(framework, variant)
  const usage         = getUsageSnippet(framework, variant, connection)
  const lastStep      = providerSetup ? 5 : 4

  return (
    <div className="space-y-4">
      {/* Selectors */}
      <div className="flex gap-3">
        <div className="flex-1 space-y-1">
          <label className="text-xs text-muted-foreground font-medium">Framework</label>
          <Select
            value={framework}
            onChange={e => {
              const next = FRAMEWORKS.find(f => f.id === e.target.value)
              if (next) setFramework(next.id)
            }}
            className="w-full"
          >
            {FRAMEWORKS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
          </Select>
        </div>
        {framework === "nextjs" && (
          <div className="flex-1 space-y-1">
            <label className="text-xs text-muted-foreground font-medium">Variant</label>
            <Select
              value={variant}
              onChange={e => {
                const next = NEXT_VARIANTS.find(v => v.id === e.target.value)
                if (next) setVariant(next.id)
              }}
              className="w-full"
            >
              {NEXT_VARIANTS.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
            </Select>
          </div>
        )}
      </div>

      {/* Agent prompt */}
      <div className="flex items-center justify-between rounded-lg border border-border bg-secondary/20 px-3 py-2.5">
        <span className="text-xs font-medium text-foreground">Give your agent everything it needs</span>
        <CopyButton text={getAgentPrompt(framework, variant, connection)} label="Copy prompt" />
      </div>

      {/* Steps */}
      <div className="pt-1">
        <Step n={1} title="Install packages">
          <CodeBlock code={installCmd} filename="terminal" />
        </Step>
        <Step n={2} title="Add environment variables">
          <CodeBlock code={getEnvFile(framework, variant, connection)} filename=".env.local" />
        </Step>
        <Step n={3} title={ssr ? "Create your server client" : "Create your Supatype client"}>
          <CodeBlock code={clientFileCode} filename={clientFilename} />
        </Step>
        {providerSetup && (
          <Step n={4} title="Wrap your app with the provider">
            <CodeBlock code={providerSetup.code} filename={providerSetup.filename} />
          </Step>
        )}
        <Step n={lastStep} title="Use in your app" last>
          <CodeBlock code={usage.code} filename={usage.filename} />
        </Step>
      </div>
    </div>
  )
}

/**
 * The Direct tab. Its string used to be a template with `[YOUR-HOST]`, port 5432 and the `postgres`
 * login and database, none of which a self-host or docker dev stack has; it now shows what the
 * server says this project's database is reached at, from the same panel as Settings.
 */
function DirectContent() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Connect directly to Postgres, useful for migrations, scripts, or any tool that takes a connection string.
      </p>
      <ConnectionStringPanel withPsql />
      <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2.5 text-xs text-muted-foreground">
        Replace [YOUR-PASSWORD] with your database password. On Cloud it is shown once when the project
        is created; if it is lost, reset it under{" "}
        <span className="text-foreground font-medium">Settings -&gt; Database</span>. On self-host it is
        under the same settings. For app integrations, the <span className="text-primary font-medium">SDK</span>{" "}
        tab gives you type-safe queries with no SQL.
      </div>
    </div>
  )
}


/**
 * The two MCP servers a project runs, each with the snippets that add it to an agent. They are
 * separate: the Studio MCP at `/mcp` is for the project's team and acts with their Studio role, the
 * app MCP at `/mcp/v1` is for the app's own users and acts as the signed-in user under the app's
 * access rules. A token for one is refused by the other.
 */
function McpSnippets({ name, url }: { name: string; url: string }) {
  return (
    <>
      {mcpSnippets(name, url).map((snippet) => (
        <div key={snippet.agent} className="space-y-1.5">
          <p className="text-xs font-medium text-foreground">{snippet.agent}</p>
          <CodeBlock code={snippet.code} filename={snippet.filename} />
        </div>
      ))}
    </>
  )
}

function StudioMcpContent({ connection }: { connection: ResolvedConnection }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Connect your own coding agent to this project. It signs in as you, in your browser, and works
        with the project&apos;s records using your Studio role. Only Studio members can use it.
      </p>
      <McpSnippets name="myproject" url={mcpAddresses(connection.url).studio} />
      <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2.5 text-xs text-muted-foreground">
        <span className="text-foreground font-medium">myproject</span> is a name you choose. For the people
        who use your app, see the <span className="text-primary font-medium">Your users</span> tab.
      </div>
    </div>
  )
}

function AppMcpContent({ connection }: { connection: ResolvedConnection }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Let the people who use your app connect their own agent to their own data. They approve it on
        your approval page, and it acts as them under your access rules. You can paste these into your
        app&apos;s help pages.
      </p>
      <McpSnippets name="myapp" url={mcpAddresses(connection.url).app} />
      <div className="rounded-lg border border-border bg-secondary/20 px-3 py-2.5 text-xs text-muted-foreground">
        It answers only once <span className="font-mono text-foreground">mcp.app.enabled</span> is true and
        a model has an <span className="font-mono text-foreground">mcp</span> block. Manage it under{" "}
        <span className="text-foreground font-medium">API, App MCP</span>.
      </div>
    </div>
  )
}

/** One way to connect as a tile: its badge, icon, name and the line under it. */
function connectTab(t: (typeof TABS)[number], active: boolean): TabItem<Tab> {
  const badge = t.badge ? TAB_BADGES[t.badge] : null
  return {
    id: t.id,
    label: (
      <>
        {badge && (
          <Badge
            variant="outline"
            className={cn(
              "absolute -top-2 left-1/2 -translate-x-1/2 text-[9px] font-semibold px-1.5 py-px whitespace-nowrap",
              badge.className,
              badge.onlyWhenActive && !active && "opacity-0",
            )}
          >
            {badge.label}
          </Badge>
        )}
        <span className={cn("transition-colors", active ? "text-primary" : "")}>{t.icon}</span>
        <span className="text-[11px] font-medium leading-tight">{t.label}</span>
        <span className="text-[10px] text-muted-foreground leading-tight hidden sm:block">{t.subtitle}</span>
      </>
    ),
  }
}

// ── Slide-in panel ────────────────────────────────────────────────────────────

export function ConnectModal({ open, onClose }: ConnectModalProps): React.ReactElement {
  const [tab, setTab]           = useState<Tab>("sdk")
  const [framework, setFramework] = useState<Framework>("nextjs")
  const [variant, setVariant]     = useState<NextVariant>("app-router")
  const connection = resolveConnection(useConnection())

  return (
    <SlidePanel
      open={open}
      onClose={onClose}
      title="Connect to your project"
      subtitle="Choose how you want to use Supatype"
      width="max-w-[460px]"
    >
      {/* Tabs */}
      <div className="-mx-5 -mt-5 px-5 py-3 mb-4 border-b border-border">
        <Tabs tabs={{ label: "Ways to connect", look: "tile", items: TABS.map((t) => connectTab(t, tab === t.id)) }} value={tab} onChange={setTab} />
      </div>

      {/* Content */}
      {tab === "sdk"    && <SdkContent connection={connection} framework={framework} setFramework={setFramework} variant={variant} setVariant={setVariant} />}
      {tab === "direct" && <DirectContent />}
      {tab === "mcp"    && <StudioMcpContent connection={connection} />}
      {tab === "app-mcp" && <AppMcpContent connection={connection} />}
    </SlidePanel>
  )
}
