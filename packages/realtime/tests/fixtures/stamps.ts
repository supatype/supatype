import type { TopicStampSource } from "../../src/topic-nudge.js"
import type { ServerMessage } from "../../src/types.js"
import type { Peer } from "./socket.js"

/** What the topic and queue wake-up tests share. */

/** A stamp source the test drives: `emit` is the database's NOTIFY. */
export class FakeStamps implements TopicStampSource {
  private onStamp: ((payload: string) => void) | null = null
  started = 0
  stopped = 0

  start(onStamp: (payload: string) => void): void {
    this.started++
    this.onStamp = onStamp
  }

  async stop(): Promise<void> {
    this.stopped++
  }

  emit(payload: string): void {
    this.onStamp?.(payload)
  }
}

let refs = 0

export async function join(peer: Peer, channel: string): Promise<ServerMessage> {
  const ref = `join-${++refs}`
  peer.send({ type: "subscribe", channel, ref })
  return peer.next((m) => m.type === "system" && m.ref === ref)
}

export const refusalOf = (peer: Peer, channel: string): ServerMessage | undefined =>
  peer.frames.find((m) => m.type === "system" && m.status === "error" && m.channel === channel)

export const broadcasts = (peer: Peer): ServerMessage[] => peer.frames.filter((m) => m.type === "broadcast")
