import React from "react"
import { CopyableString } from "../../components/CopyableString.js"
import { ErrorBanner } from "../../components/ErrorBanner.js"
import { Card, LoadingRows, Notice, PageHeader } from "../../components/ui.js"
import {
  PASSWORD_PLACEHOLDER,
  hostAndPort,
  useDatabaseConnection,
  type KafkaEndpoint,
} from "../../hooks/useDatabaseConnection.js"
import { useTopicList } from "../../hooks/useTopics.js"
import { topicValue } from "./shared.js"

const NOT_REPORTED = "This server does not report a Kafka address. Update Supatype to see it here."

/** `value` as one shell word, single-quoted only when it holds something a shell would read. */
function shellWord(value: string): string {
  return /^[\w./:@-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`
}

/** A `kcat` consumer of `topic`, with the placeholder where the password goes. */
function kcatCommand(kafka: KafkaEndpoint, topic: string): string {
  return [
    "kcat",
    `-b ${shellWord(hostAndPort(kafka.host, kafka.port))}`,
    `-X security.protocol=${kafka.securityProtocol}`,
    `-X sasl.mechanisms=${kafka.saslMechanism}`,
    `-X sasl.username=${shellWord(kafka.user)}`,
    `-X sasl.password=${PASSWORD_PLACEHOLDER}`,
    ...(kafka.caFile ? [`-X ssl.ca.location=${shellWord(kafka.caFile)}`] : []),
    `-C -t ${topic}`,
  ].join(" ")
}

function Endpoint({ kafka }: { kafka: KafkaEndpoint }): React.ReactElement {
  return (
    <Card className="space-y-3 p-4">
      <CopyableString label="Bootstrap servers" value={hostAndPort(kafka.host, kafka.port)} />
      <CopyableString label="Security protocol" value={kafka.securityProtocol} />
      <CopyableString label="SASL mechanism" value={kafka.saslMechanism} />
      <CopyableString label="Username" value={kafka.user} />
      {kafka.caFile ? <CopyableString label="CA file" value={kafka.caFile} /> : null}
      <p className="text-xs text-muted-foreground">The password is the database password for {kafka.user}.</p>
    </Card>
  )
}

/** The Kafka names of the project's topics, and a command that reads the first. */
function Clients({ kafka }: { kafka: KafkaEndpoint }): React.ReactElement {
  // A failed or empty list leaves the naming rule and a placeholder, which still say what to type.
  const { data } = useTopicList()
  const names = (data ?? []).map(topicValue)
  return (
    <Card className="space-y-3 p-4">
      <p className="text-xs text-muted-foreground">
        Each topic is the Kafka topic <code>topics.&lt;name&gt;_q</code>, with dashes in the name turned into underscores.
      </p>
      {names.length > 0 ? <CopyableString label="Kafka topics" value={names.join("\n")} /> : null}
      <CopyableString label="Read a topic with kcat" value={kcatCommand(kafka, names[0] ?? "topics.[YOUR-TOPIC]_q")} />
    </Card>
  )
}

function KafkaConnection(): React.ReactElement {
  const { data, loading, error, refetch } = useDatabaseConnection()
  if (error !== null) return <ErrorBanner message={error} onRetry={refetch} />
  if (loading && data === null) return <LoadingRows />
  if (!data?.kafka) return <Notice>{data?.kafkaUnavailable ?? NOT_REPORTED}</Notice>
  return (
    <>
      <Endpoint kafka={data.kafka} />
      <Clients kafka={data.kafka} />
    </>
  )
}

export function TopicsConnect(): React.ReactElement {
  return (
    <div className="space-y-4">
      <PageHeader title="Connect" />
      <KafkaConnection />
    </div>
  )
}
