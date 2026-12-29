import { createServer, type Server, type Socket } from "node:net"

/**
 * A stand-in Postgres that speaks enough of the wire protocol for node-postgres, and that can go
 * silent: it stops reading and writing on the connections it holds without closing them, which is
 * what a client sees when the database's machine dies. Connections opened afterwards are served, as
 * by the spare the database moved to.
 */

export type Row = Record<string, string | number | boolean>

/** What one statement gets: rows, rows after a wait, or nothing ever again on that connection. */
export type Reply = Row[] | { rows: Row[]; delayMs: number } | "silent"

interface Connection {
  socket: Socket
  pid: number
  silent: boolean
  /** Bytes not yet making a whole message. */
  pending: Buffer
  started: boolean
  sql: string
  replies: Promise<void>
}

export interface FakePostgres {
  url: string
  /** Every statement received, in order. */
  statements: string[]
  /** Backends a client can find in `pg_stat_activity`: those not lost to silence. */
  livePids(): number[]
  /** How many connections have been opened. */
  opened(): number
  goSilent(): void
  /** Close every connection, as a server that is shut down does. */
  disconnect(): void
  close(): Promise<void>
}

export type Answer = (sql: string, pid: number, params: string[]) => Reply

function message(type: string, body: Buffer = Buffer.alloc(0)): Buffer {
  const head = Buffer.alloc(5)
  head.write(type)
  head.writeInt32BE(body.length + 4, 1)
  return Buffer.concat([head, body])
}

const int16 = (n: number): Buffer => Buffer.from([n >> 8, n & 0xff])
const int32 = (n: number): Buffer => {
  const b = Buffer.alloc(4)
  b.writeInt32BE(n)
  return b
}
const text = (s: string): Buffer => Buffer.from(`${s}\0`)
const ready = message("Z", Buffer.from("I"))

/** Type OIDs for bool, int4 and text. */
const oidOf = (value: Row[string]): number => (typeof value === "boolean" ? 16 : typeof value === "number" ? 23 : 25)

function description(row: Row): Buffer {
  const fields = Object.entries(row).map(([name, value]) =>
    Buffer.concat([text(name), int32(0), int16(0), int32(oidOf(value)), int16(-1 & 0xffff), int32(-1), int16(0)]),
  )
  return message("T", Buffer.concat([int16(fields.length), ...fields]))
}

function dataRow(row: Row): Buffer {
  const cells = Object.values(row).map((value) => {
    const cell = Buffer.from(typeof value === "boolean" ? (value ? "t" : "f") : String(value))
    return Buffer.concat([int32(cell.length), cell])
  })
  return message("D", Buffer.concat([int16(cells.length), ...cells]))
}

function result(rows: Row[]): Buffer {
  const head = rows[0] === undefined ? message("n") : description(rows[0])
  return Buffer.concat([head, ...rows.map(dataRow), message("C", text(`SELECT ${rows.length}`))])
}

/** The text parameters of a Bind message. */
function boundParams(body: Buffer): string[] {
  let at = body.indexOf(0, body.indexOf(0) + 1) + 1
  at += 2 + body.readInt16BE(at) * 2
  const count = body.readInt16BE(at)
  at += 2
  const params: string[] = []
  for (let i = 0; i < count; i++) {
    const length = body.readInt32BE(at)
    at += 4
    params.push(length < 0 ? "" : body.toString("utf8", at, at + length))
    at += Math.max(length, 0)
  }
  return params
}

class FakeServer implements FakePostgres {
  url = ""
  statements: string[] = []
  private connections: Connection[] = []
  private params: string[] = []
  private readonly server: Server = createServer((socket) => this.accept(socket))

  constructor(private readonly answer: Answer) {}

  async listen(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve))
    const address = this.server.address()
    if (address === null || typeof address === "string") throw new Error("the fake database has no port")
    this.url = `postgres://fake:fake@127.0.0.1:${address.port}/fake`
    return this
  }

  livePids(): number[] {
    return this.connections.filter((c) => !c.silent && !c.socket.destroyed).map((c) => c.pid)
  }

  opened(): number {
    return this.connections.length
  }

  goSilent(): void {
    for (const connection of this.connections) this.silence(connection)
  }

  disconnect(): void {
    for (const connection of this.connections) connection.socket.destroy()
  }

  async close(): Promise<void> {
    this.disconnect()
    await new Promise<void>((resolve) => this.server.close(() => resolve()))
  }

  private silence(connection: Connection): void {
    connection.silent = true
    connection.socket.pause()
  }

  private accept(socket: Socket): void {
    const pid = this.connections.length + 1
    const connection: Connection = {
      socket, pid, silent: false, pending: Buffer.alloc(0), started: false, sql: "", replies: Promise.resolve(),
    }
    this.connections.push(connection)
    socket.on("error", () => undefined)
    socket.on("data", (chunk) => this.receive(connection, chunk))
  }

  private receive(connection: Connection, chunk: Buffer): void {
    connection.pending = Buffer.concat([connection.pending, chunk])
    for (;;) {
      const header = connection.started ? 1 : 0
      const pending = connection.pending
      if (pending.length < header + 4) return
      const end = header + pending.readInt32BE(header)
      if (pending.length < end) return
      connection.pending = pending.subarray(end)
      if (connection.started) this.handle(connection, String.fromCharCode(pending[0]!), pending.subarray(5, end))
      else this.start(connection)
    }
  }

  private start(connection: Connection): void {
    connection.started = true
    this.send(connection, Buffer.concat([message("R", int32(0)), ready]))
  }

  private handle(connection: Connection, type: string, body: Buffer): void {
    if (type === "X") connection.socket.end()
    if (type === "P") {
      const from = body.indexOf(0) + 1
      connection.sql = body.toString("utf8", from, body.indexOf(0, from))
      this.send(connection, message("1"))
    }
    if (type === "B") {
      this.params = boundParams(body)
      this.send(connection, message("2"))
    }
    if (type === "Q") this.run(connection, body.toString("utf8", 0, body.length - 1), [], true)
    if (type === "E") this.run(connection, connection.sql, this.params, false)
    if (type === "S") this.send(connection, ready)
  }

  private run(connection: Connection, sql: string, params: string[], simple: boolean): void {
    if (connection.silent) return
    this.statements.push(sql)
    const reply = this.answer(sql, connection.pid, params)
    if (reply === "silent") return this.silence(connection)
    const { rows, delayMs } = Array.isArray(reply) ? { rows: reply, delayMs: 0 } : reply
    const bytes = simple ? Buffer.concat([result(rows), ready]) : result(rows)
    this.send(connection, bytes, delayMs)
  }

  /** Replies leave in the order they were asked for, however long one of them waits. */
  private send(connection: Connection, bytes: Buffer, delayMs = 0): void {
    connection.replies = connection.replies.then(async () => {
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))
      if (!connection.silent && !connection.socket.destroyed) connection.socket.write(bytes)
    })
  }
}

export function fakePostgres(answer: Answer = () => []): Promise<FakePostgres> {
  return new FakeServer(answer).listen()
}

/** `promise`, failing the test with `what` when it has not settled within `ms`. */
export function within<T>(what: string, ms: number, promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms waiting for ${what}`)), ms)
  })
  return Promise.race([promise, late]).finally(() => clearTimeout(timer))
}
