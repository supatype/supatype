/**
 * Schema-declared outbound webhooks and their delivery history. Webhooks are declared on models in
 * the schema; Studio lists them, shows every stored delivery and its attempts, and lets an operator
 * resend a delivery.
 */

import React, { useCallback, useMemo, useState } from "react"
import { useStudioClient } from "../StudioCore.js"
import { EmptyState } from "../components/EmptyState.js"
import { ErrorBanner } from "../components/ErrorBanner.js"
import { Badge, Button, LoadingRows, PageHeader, TableCard, Td, Th, tableRowClass, type BadgeVariant } from "../components/ui.js"
import { useApiQuery } from "../hooks/useApiQuery.js"
import { useInterval } from "../hooks/useTabActivity.js"
import { formatDuration, formatUtc } from "../lib/schedule-words.js"
import {
  fetchDeliveries,
  fetchWebhooks,
  resendDelivery,
  type DeliveryStatus,
  type WebhookDelivery,
  type WebhookEntry,
  type WebhookListing,
} from "../lib/webhooks-admin.js"

const REFRESH_MS = 30_000

const STATUS_VARIANT: Record<DeliveryStatus, BadgeVariant> = {
  pending: "outline",
  sending: "blue",
  retrying: "yellow",
  delivered: "green",
  failed: "red",
}

function targetOf(webhook: WebhookEntry): string {
  if (webhook.url !== undefined && webhook.url !== "") return webhook.url
  if (webhook.urlFromEnv !== undefined) return `env(${webhook.urlFromEnv})`
  return "not set"
}

function WebhookRow({ webhook, selected, onSelect }: {
  webhook: WebhookEntry
  selected: boolean
  onSelect: (name: string) => void
}): React.ReactElement {
  return (
    <tr className={tableRowClass(true)}>
      <Td className="font-medium font-mono">{webhook.name}</Td>
      <Td>{webhook.model}</Td>
      <Td className="font-mono text-xs">{webhook.table}</Td>
      <Td className="text-xs">{webhook.events.join(", ")}</Td>
      <Td className="font-mono text-xs text-muted-foreground">{targetOf(webhook)}</Td>
      <Td>
        <Button size="xs" variant={selected ? "primary" : "secondary"} onClick={() => onSelect(webhook.name)}>
          {selected ? "Hide deliveries" : "Deliveries"}
        </Button>
      </Td>
    </tr>
  )
}

function AttemptSummary({ delivery }: { delivery: WebhookDelivery }): React.ReactElement {
  if (delivery.attemptLog.length === 0) {
    return <span className="text-xs text-muted-foreground">No attempts yet</span>
  }
  return (
    <div className="flex flex-col gap-0.5">
      {delivery.attemptLog.map((attempt) => (
        <span key={attempt.id} className="text-xs text-muted-foreground">
          #{attempt.attemptNumber} {attempt.status}
          {attempt.responseStatus === undefined ? "" : ` ${attempt.responseStatus}`}
          {`, ${formatDuration(attempt.durationMs)}`}
          {attempt.error === undefined ? "" : `, ${attempt.error}`}
        </span>
      ))}
    </div>
  )
}

function DeliveryRow({ delivery, resending, onResend }: {
  delivery: WebhookDelivery
  resending: string | null
  onResend: (delivery: WebhookDelivery) => void
}): React.ReactElement {
  return (
    <tr className={tableRowClass(false)}>
      <Td className="text-xs text-muted-foreground">{formatUtc(delivery.occurredAt)}</Td>
      <Td className="font-mono text-xs">{delivery.event}</Td>
      <Td>
        <Badge variant={STATUS_VARIANT[delivery.status]}>{delivery.status}</Badge>
        {delivery.nextAttemptAt !== null && (
          <div className="text-xs text-muted-foreground">Retry at {formatUtc(delivery.nextAttemptAt)}</div>
        )}
      </Td>
      <Td className="text-xs">{delivery.attempts}</Td>
      <Td><AttemptSummary delivery={delivery} /></Td>
      <Td>
        <Button size="xs" disabled={resending !== null} onClick={() => onResend(delivery)}>
          {resending === delivery.id ? "Resending..." : "Resend"}
        </Button>
      </Td>
    </tr>
  )
}

function DeliveriesView({ webhook }: { webhook: string }): React.ReactElement {
  const client = useStudioClient()
  const { data, error, refetch } = useApiQuery<WebhookDelivery[]>(
    () => fetchDeliveries(client, webhook),
    [client, webhook],
  )
  const [resending, setResending] = useState<string | null>(null)
  const [resendError, setResendError] = useState<string | null>(null)

  const onResend = useCallback((delivery: WebhookDelivery) => {
    setResending(delivery.id)
    setResendError(null)
    resendDelivery(client, webhook, delivery.id)
      .catch((err: unknown) => setResendError(err instanceof Error ? err.message : "Could not resend the delivery"))
      .finally(() => {
        setResending(null)
        refetch()
      })
  }, [client, webhook, refetch])

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-foreground">Deliveries for <span className="font-mono">{webhook}</span></h2>
        <Button size="xs" onClick={refetch}>Refresh deliveries</Button>
      </div>
      {resendError !== null && <ErrorBanner message={resendError} />}
      {error !== null && data === null ? (
        <ErrorBanner message={error} onRetry={refetch} />
      ) : data === null ? (
        <LoadingRows count={2} />
      ) : data.length === 0 ? (
        <EmptyState title="No deliveries yet" description="Deliveries appear here when a matching record is created, updated or deleted." />
      ) : (
        <TableCard head={<><Th>Occurred</Th><Th>Event</Th><Th>Status</Th><Th>Attempts</Th><Th>Attempt detail</Th><Th /></>}>
          {data.map((delivery) => (
            <DeliveryRow key={delivery.id} delivery={delivery} resending={resending} onResend={onResend} />
          ))}
        </TableCard>
      )}
    </div>
  )
}

export function Webhooks(): React.ReactElement {
  const client = useStudioClient()
  const { data, error, refetch } = useApiQuery<WebhookListing>(() => fetchWebhooks(client), [client])
  const [selected, setSelected] = useState<string | null>(null)
  useInterval(refetch, REFRESH_MS)

  const onSelect = useCallback((name: string) => {
    setSelected((current) => (current === name ? null : name))
  }, [])
  const onRefresh = useCallback(() => {
    refetch()
  }, [refetch])

  const selectedWebhook = useMemo(
    () => (data?.webhooks ?? []).find((webhook) => webhook.name === selected)?.name ?? null,
    [data?.webhooks, selected],
  )

  if (error !== null && data === null) return <ErrorBanner message={error} onRetry={refetch} />
  if (data === null) return <LoadingRows />
  return (
    <div className="flex flex-col gap-4">
      {data.webhooks.length === 0 ? (
        <EmptyState
          title="No webhooks"
          description="Declare webhooks under a model's webhooks block in the schema and run supatype push."
          action={onRefresh}
          actionLabel="Refresh"
        />
      ) : (
        <>
          <PageHeader title="Webhooks" action={<Button size="xs" onClick={onRefresh}>Refresh</Button>} />
          <TableCard head={<><Th>Webhook</Th><Th>Model</Th><Th>Table</Th><Th>Events</Th><Th>Target</Th><Th /></>}>
            {data.webhooks.map((webhook) => (
              <WebhookRow
                key={webhook.name}
                webhook={webhook}
                selected={selectedWebhook === webhook.name}
                onSelect={onSelect}
              />
            ))}
          </TableCard>
        </>
      )}
      {selectedWebhook !== null && <DeliveriesView key={selectedWebhook} webhook={selectedWebhook} />}
    </div>
  )
}
