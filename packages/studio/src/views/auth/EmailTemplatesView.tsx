import React, { useState } from "react"
import { useStudioClient } from "../../StudioCore.js"
import { Badge, Button, Card, ConfirmButton, Input, Notice, SavedNotice, Skeleton, Textarea, type DestructiveQuestion } from "../../components/ui.js"
import { ErrorBanner } from "../../components/ErrorBanner.js"
import { useEmailTemplate, type EmailTemplateState } from "../../hooks/useEmailTemplate.js"

const TEMPLATE_TYPES = [
  { id: "invite",        label: "Invite User" },
  { id: "confirmation",  label: "Signup" },
  { id: "recovery",      label: "Reset Password" },
  { id: "magiclink",     label: "Magic Link" },
  { id: "email_change",  label: "Email Change" },
] as const

type TemplateId = (typeof TEMPLATE_TYPES)[number]["id"]

const TEMPLATE_VARS: Record<TemplateId, string[]> = {
  invite: ["{{ .ConfirmationURL }}", "{{ .SiteURL }}", "{{ .Email }}", "{{ .InviterName }}"],
  confirmation: ["{{ .ConfirmationURL }}", "{{ .SiteURL }}", "{{ .Email }}", "{{ .Token }}"],
  recovery: ["{{ .ConfirmationURL }}", "{{ .SiteURL }}", "{{ .Email }}", "{{ .Token }}"],
  magiclink: ["{{ .ConfirmationURL }}", "{{ .SiteURL }}", "{{ .Email }}", "{{ .Token }}"],
  email_change: ["{{ .ConfirmationURL }}", "{{ .SiteURL }}", "{{ .Email }}", "{{ .NewEmail }}", "{{ .Token }}"],
}

function TemplateNav({ selected, onSelect }: { selected: TemplateId; onSelect: (id: TemplateId) => void }): React.ReactElement {
  return (
    <div className="w-44 shrink-0">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 px-1">Templates</h2>
      <nav className="flex flex-col gap-0.5">
        {TEMPLATE_TYPES.map((t) => (
          <Button
            key={t.id}
            variant="ghost"
            size="md"
            className={selected === t.id ? "bg-accent text-foreground" : ""}
            onClick={() => onSelect(t.id)}
          >
            {t.label}
          </Button>
        ))}
      </nav>
    </div>
  )
}

function Preview({ state }: { state: EmailTemplateState }): React.ReactElement {
  return (
    <Card className="p-4">
      <p className="text-xs text-muted-foreground mb-2">Subject: <strong className="text-foreground">{state.template.subject}</strong></p>
      <iframe
        title="email preview"
        srcDoc={state.template.content}
        className="w-full min-h-[400px] border border-border rounded-md bg-white"
        sandbox="allow-same-origin"
      />
    </Card>
  )
}

/** Buttons that append a template variable to the body. */
function Variables({ variables, setContent }: { variables: string[]; setContent: EmailTemplateState["setContent"] }): React.ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs text-muted-foreground">Variables:</span>
      {variables.map((v) => (
        <Button key={v} variant="ghost" size="xs" className="font-mono" onClick={() => setContent((c) => c + v)}>
          {v}
        </Button>
      ))}
    </div>
  )
}

function Editor({ state, variables }: { state: EmailTemplateState; variables: string[] }): React.ReactElement {
  const { locked } = state.template
  return (
    <div className="space-y-3">
      <div>
        <label className="block text-xs text-muted-foreground mb-1">Subject line</label>
        <Input type="text" readOnly={locked} value={state.template.subject} onChange={(e) => state.setSubject(e.target.value)} />
      </div>
      <div>
        <label className="block text-xs text-muted-foreground mb-1">Body (HTML)</label>
        <Textarea
          readOnly={locked}
          value={state.template.content}
          onChange={(e) => {
            const next = e.target.value
            state.setContent(() => next)
          }}
          className="min-h-[320px] resize-y"
        />
      </div>
      {!locked && <Variables variables={variables} setContent={state.setContent} />}
    </div>
  )
}

/** A reset deletes the saved edit, which nothing keeps a copy of. */
const RESET_QUESTION: DestructiveQuestion = {
  title: "Reset this template to the default?",
  detail: <p>The saved edit is deleted, and every email of this kind uses the configured or built-in template from now on.</p>,
  answer: "Reset template",
}

/** Save, and, while a saved edit is in force, say so and offer to go back to the default. */
function Actions({ state }: { state: EmailTemplateState }): React.ReactElement {
  const { savedAt } = state.template
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button variant="primary" disabled={state.busy} onClick={() => void state.save()}>
        {state.busy ? "Saving…" : "Save template"}
      </Button>
      <SavedNotice at={state.savedAt} />
      {savedAt !== null && (
        <>
          <Badge variant="green">Saved edit in force since {new Date(savedAt).toLocaleString()}</Badge>
          <ConfirmButton disabled={state.busy} ask={RESET_QUESTION} act={() => void state.reset()}>
            Reset to default
          </ConfirmButton>
        </>
      )}
    </div>
  )
}

export function EmailTemplatesView(): React.ReactElement {
  const client = useStudioClient()
  const [selected, setSelected] = useState<TemplateId>("confirmation")
  const [preview, setPreview] = useState(false)
  const state = useEmailTemplate(client, selected)

  return (
    <div className="flex gap-4 h-full min-h-[600px]">
      <TemplateNav selected={selected} onSelect={setSelected} />

      <div className="flex-1 space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold text-foreground">
            {TEMPLATE_TYPES.find((t) => t.id === selected)?.label}
          </h1>
          <div className="flex items-center gap-2">
            <Button variant={preview ? "ghost" : "secondary"} onClick={() => setPreview(false)}>Edit</Button>
            <Button variant={preview ? "secondary" : "ghost"} onClick={() => setPreview(true)}>Preview</Button>
          </div>
        </div>

        {state.error && <ErrorBanner message={state.error} />}
        {state.template.locked && (
          <Notice>Supatype sends these emails for you on the Free plan, so their wording is fixed: add your own email sender or upgrade your plan to change it.</Notice>
        )}

        {state.loading ? (
          <div className="space-y-2">
            <Skeleton className="h-8" />
            <Skeleton className="h-48" />
          </div>
        ) : preview ? (
          <Preview state={state} />
        ) : (
          <Editor state={state} variables={TEMPLATE_VARS[selected]} />
        )}

        {!state.template.locked && <Actions state={state} />}
      </div>
    </div>
  )
}
