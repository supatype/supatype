import { WebSocketServer, WebSocket } from "ws"
import type { IncomingMessage } from "node:http"
import { createServer } from "node:http"
import type { RealtimeEnv } from "./env.js"
import { verifyToken, type JwtClaims } from "./auth.js"
import { parseJwtSecrets, type SecretInput } from "./jwt-secrets.js"
import {
  ChannelManager,
  admitChannelAction,
  boundedUserAgent,
  parseClientParam,
  presenceKey,
  type ChannelAction,
  type ClientSocket,
  type ConnectedClient,
} from "./channels.js"
import { ReplicationListener, committedBefore, lsnValue } from "./replication.js"
import { parseClientMessage } from "./client-message.js"
import { MessageOrder } from "./message-order.js"
import { isArrayOf, isShape, isString, type FromShape } from "./json.js"
import { RealtimeUnsupportedError } from "./capability.js"
import { RlsFilter } from "./rls.js"
import type { ChannelDatabase } from "./channel-db.js"
import { ChannelCatalog } from "./channel-catalog.js"
import { ChannelGuard } from "./channel-guard.js"
import { ChannelEnforcer } from "./channel-enforcement.js"
import { refusals, type ChannelGrant } from "./channel-access.js"
import { refusal, type Refusal } from "./refusal-codes.js"
import { sendChecksAdmit } from "./send-checks.js"
import { PgTopicListener, channelOfStamp, STAMPED_EVENT, STAMPED_PAYLOAD, reservedChannel, type TopicStampSource } from "./topic-nudge.js"
import { isOutboxChange, outboxBroadcast } from "./outbox.js"
import { DEFAULT_CHANNEL_RECHECK_SECONDS } from "./env.js"
import { relationRefusal } from "./table-catalog.js"
import { filterIsMaskSafe } from "./field-mask.js"
import { matchesFilter, unreadableCondition } from "./filter-match.js"
import { TOKEN_EXPIRED_CLOSE, TokenExpiry } from "./token-expiry.js"
import {
  DEFAULT_SESSION_CHECK_SECONDS,
  SESSION_ENDED_CODE,
  SESSION_ENDED_REASON,
  SessionCheck,
  sessionIdOf,
  type SessionSource,
} from "./session-check.js"
import { AdminServer } from "./admin/server.js"
import { Tap, type ChangeRecord } from "./admin/tap.js"
import type { BroadcastInput } from "./admin/broadcast.js"
import { CHANGES_SKIPPED } from "./types.js"
import type {
  ClientMessage,
  ServerMessage,
  SubscribeMessage,
  Subscription,
  WalChange,
  PresenceEntry,
  PresenceTrackMessage,
  BroadcastMessage,
} from "./types.js"

/** What a server can be given instead of building its own, for embedders and tests. */
export interface RealtimeServerDeps {
  rlsFilter?: RlsFilter | undefined
  /**
   * Where channel rules are asked. Defaults to the rls filter's own pool; a test gives one that
   * counts what it is asked and can be made to fail.
   */
  channelDb?: ChannelDatabase | undefined
  /**
   * Where `pg_topics_stamped` notifications come from. Defaults to a dedicated connection to the
   * database running `LISTEN pg_topics_stamped`; a test gives one it drives by hand.
   */
  topicStamps?: TopicStampSource | undefined
  /** Where sessions are asked about. Defaults to the rls filter's own pool; a test gives its own. */
  sessions?: SessionSource | undefined
  /** The inspector's message tap; one is created when not given. */
  tap?: Tap | undefined
  /**
   * Called once when startup fails in a way that retrying cannot fix (a wrong password, a missing
   * privilege). Defaults to stopping the server and exiting with that code, so the orchestrator
   * restarts it; a test gives one that records the call.
   */
  onFatal?: ((exitCode: number) => void) | undefined
}

/** One subscriber of one table, as the dispatch loop walks them. */
interface SubscriberEntry {
  clientId: string
  client: ConnectedClient
  subscription: Subscription
}

/**
 * The `ref` a reply echoes: the one its request carried, or none. A request without one is
 * answered exactly as it was before refs existed, so an older client sees no new field.
 */
function withRef(ref: string | undefined): { ref?: string } {
  return ref === undefined ? {} : { ref }
}

/** What this server announces on a socket's first frame. */
const SERVER_FEATURES = ["private_channels", CHANGES_SKIPPED]

/** What the database said about a join: why it is refused, and the WAL position it starts at. */
interface JoinCheck {
  refusal: string | null
  startLsn?: bigint | undefined
}

/**
 * The join a channel already holds on `target`'s table, if any. A join sent again in place (a
 * rejoin, or a new event or filter) is owed every change the join it replaces was owed, so it keeps
 * that join's position, and no new one is read for it. A join that wanted no row changes holds no
 * position, so a row join after it is a first join, not a rejoin.
 */
function sameTableJoin(
  previous: Subscription | undefined,
  target: { schema: string; table: string },
): Subscription | undefined {
  if (previous === undefined || previous.withoutRows === true) return undefined
  return previous.schema === target.schema && previous.table === target.table ? previous : undefined
}

/**
 * Whether a join is a row join whose table must be checked.
 *
 * `changes: true` says so. The exact `@supatype/client@0.7.0` frame says nothing: a `table`, no
 * `changes` key and no `ref`, and it always meant row changes. Leaving it unchecked let an anon
 * join on a table it could not read report SUBSCRIBED (FF-21). Clients from 0.8.0 to 0.9.1 send no
 * `changes` either, but every join of theirs carries a `ref`, and a broadcast or presence join of
 * theirs names the table its channel name reads as (R2-RB2), so a `ref` keeps them unchecked.
 */
function isCheckedRowJoin(msg: SubscribeMessage): boolean {
  if (msg.changes !== undefined) return msg.changes === true
  return msg.table !== undefined && msg.ref === undefined
}

/** Schemas whose changes a shared instance never forwards: platform and service internals. */
function isInternalSchema(schema: string): boolean {
  return (
    schema.endsWith("_auth") ||
    schema.endsWith("_internal") ||
    schema === "auth" ||
    schema === "_supatype" ||
    schema === "storage" ||
    schema === "extensions" ||
    schema.startsWith("pg_") ||
    schema === "_platform" ||
    schema === "cron"
  )
}

const PROJECT_ROUTE = { ref: isString, jwtSecret: isString, tier: isString, status: isString } as const

/** Cached routing table entry for multi-tenant mode. */
type ProjectRoute = FromShape<typeof PROJECT_ROUTE>

/** What the control plane's routing table API answers with. */
const isRoutingTable = isShape({ routes: isArrayOf(isShape(PROJECT_ROUTE)) })

/** The `X-Supatype-Project` header, when it is sent once. */
function projectHeader(req: IncomingMessage): string | undefined {
  const header = req.headers["x-supatype-project"]
  return typeof header === "string" ? header : undefined
}

export class RealtimeServer {
  private env: RealtimeEnv
  private wss: WebSocketServer | null = null
  private channels: ChannelManager
  private replication: ReplicationListener
  private rlsFilter: RlsFilter
  /** The WAL position read the joins arriving now share, while it is in flight. */
  private walPositionRead: Promise<string | null> | null = null
  private httpServer: ReturnType<typeof createServer> | null = null
  /** The inspector's internal admin API, when `adminPort` is set. */
  private admin: AdminServer | null = null
  /** The inspector's message tap. Inactive, and costing one boolean check, until a stream opens. */
  private readonly tap: Tap
  /** The in-flight initial replication connection, so shutdown and tests can await it. */
  private replicationStartup: Promise<void> = Promise.resolve()
  /** Set by `stop()`, so a startup abandoned by the shutdown is not reported as a failure. */
  private stopping = false
  /** Set when startup failed for good: liveness then fails so the orchestrator restarts the process. */
  private fatal = false
  private readonly onFatal: (exitCode: number) => void

  /** Cached project routes for multi-tenant JWT verification + tier limits. */
  private projectRoutes = new Map<string, ProjectRoute>()
  private routingCacheTimer: ReturnType<typeof setInterval> | null = null
  /** Closes each authenticated socket when its token expires. */
  private readonly tokenExpiry = new TokenExpiry()
  /** Closes a socket whose session ended, or null on a shared instance: see {@link SessionCheck}. */
  private readonly sessions: SessionCheck | null
  /** Decides who may join, send on and track on a channel: see {@link ChannelGuard}. */
  private readonly guard: ChannelGuard
  /** Keeps what a socket holds in step with what it may hold: see {@link ChannelEnforcer}. */
  private readonly enforcer: ChannelEnforcer
  /** Tells topic and queue channels of a stamp, or null on a shared instance, which serves neither. */
  private readonly topicStamps: TopicStampSource | null

  constructor(env: RealtimeEnv, deps: RealtimeServerDeps = {}) {
    this.env = env
    this.tap = deps.tap ?? new Tap()
    this.onFatal = deps.onFatal ?? ((code) => this.stopAndExit(code))
    this.channels = new ChannelManager()
    this.replication = new ReplicationListener({
      databaseUrl: env.databaseUrl,
      slotName: env.slotName,
      publicationName: env.publicationName,
      pollInterval: env.replicationPollInterval,
    })
    this.rlsFilter = deps.rlsFilter ?? new RlsFilter(env.databaseUrl, env.logLevel)
    const channelDb = deps.channelDb ?? this.rlsFilter
    const catalog = new ChannelCatalog(channelDb, env.channels, (message) => console.error(`[realtime] ${message}`))
    const log = (message: string): void => console.error(`[realtime] ${message}`)
    this.guard = new ChannelGuard(channelDb, catalog, env.multiTenant, log)
    this.topicStamps = env.multiTenant ? null : (deps.topicStamps ?? PgTopicListener.forDatabase(env.databaseUrl, log))
    this.enforcer = new ChannelEnforcer(
      this.channels,
      this.guard,
      catalog,
      {
        refuse: (client, channel, why) => this.refuse(client, channel, why),
        announceLeave: (client, channel, entry) => this.announcePresence(client, channel, { joins: [], leaves: [entry] }),
      },
      log,
      env.channelRecheckSeconds ?? DEFAULT_CHANNEL_RECHECK_SECONDS,
    )
    // A shared instance serves many projects, each with its own auth schema, and nothing tells it
    // which is whose. So it asks about none.
    const sessionMs = (env.sessionCheckSeconds ?? DEFAULT_SESSION_CHECK_SECONDS) * 1000
    this.sessions = env.multiTenant ? null : new SessionCheck(deps.sessions ?? this.rlsFilter, sessionMs, log)
  }

  async start(): Promise<void> {
    // HTTP server for health checks + WebSocket upgrade
    this.httpServer = createServer((req, res) => {
      const path = req.url?.split("?")[0] ?? ""
      // Liveness is "the process is up"; readiness is "replication is actually connected". They used
      // to be the same answer, which was fine only because the server refused to listen at all until
      // replication was up: so a database that was merely slow took the container down instead of
      // reporting itself as not ready yet.
      if (path === "/health" || path === "/health/live") {
        // A process that failed startup for good must not report itself alive: it would never be
        // restarted, and the project would never become ready.
        res.writeHead(this.fatal ? 503 : 200, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ status: this.fatal ? "failed" : "ok" }))
        return
      }
      if (path === "/health/ready") {
        const ready = this.replication.isConnected()
        const unsupported = this.replication.unsupportedReason()
        res.writeHead(ready ? 200 : 503, { "Content-Type": "application/json" })
        res.end(
          JSON.stringify({
            status: ready ? "ok" : unsupported ? "unsupported" : "waiting for database",
            // Named rather than implied: "not ready" that will never become ready is a different
            // operational fact from "not ready yet", and a gateway or dashboard has to tell them
            // apart to say anything useful.
            ...(unsupported !== null && { reason: unsupported }),
          }),
        )
        return
      }
      res.writeHead(404)
      res.end()
    })

    this.wss = new WebSocketServer({ server: this.httpServer })

    this.wss.on("connection", (ws, req) => {
      this.handleConnection(ws, req)
    })

    // In multi-tenant mode, start routing table cache refresh
    if (this.env.multiTenant && this.env.routingTableUrl) {
      await this.refreshRoutingTable()
      this.routingCacheTimer = setInterval(() => {
        void this.refreshRoutingTable()
      }, this.env.routingTableRefreshMs)
    }

    // Start logical replication
    // Returned, not fired and forgotten: the listener waits for a page of deliveries before it reads
    // the next, so a transaction of 100,000 rows is not 100,000 deliveries in flight at once.
    this.replication.onChange((change) => this.dispatchChange(change))
    this.replication.onChangesSkipped(() => this.announceSkippedChanges())
    // A push can add, change or remove a field rule, and those are read from security
    // labels and cached, as are table shapes (keys, columns, predicates). Re-read them rather
    // than wait out the TTL, so a newly restricted column stops being broadcast at the push
    // rather than up to a TTL later.
    this.replication.onSchemaChange(() => {
      this.rlsFilter.invalidateCatalogs()
      // The same push can change a channel's rules or the project's mode, so what sockets already
      // hold is judged again against the new ones.
      if (!this.env.multiTenant) void this.enforcer.afterSchemaPush()
    })
    this.startChannelEnforcement()
    this.topicStamps?.start((payload) => this.wakeStamped(payload))

    // Listen first, then connect. The old order awaited replication before binding the port, so a
    // database that was not up yet meant no health endpoint to ask and, since the rejection reached
    // `main()`: no process either. Now the port opens, `/health/ready` answers 503 with the reason,
    // and replication keeps retrying behind it.
    await new Promise<void>((resolve) => {
      this.httpServer!.listen(this.env.port, this.env.host, () => {
        console.log(`[realtime] WebSocket server listening on port ${this.port}${this.env.multiTenant ? " (multi-tenant)" : ""}`)
        resolve()
      })
    })
    await this.startAdmin()

    this.replicationStartup = this.replication.start().catch((err) => {
      // A database that cannot do logical decoding is already reported by the listener, and the
      // service stays up serving presence and broadcast, only change-subscriptions are gone.
      if (err instanceof RealtimeUnsupportedError) return
      // Stopped while still waiting for the database: the retry hands back its last error, and
      // that is a shutdown, not a failure. Treating it as one marked a clean stop as exit code 1.
      if (this.stopping) return
      // Anything else non-transient is a broken process, not a missing feature.
      console.error("[realtime] replication failed to start:", err)
      process.exitCode = 1
      this.fatal = true
      this.onFatal(1)
    })
  }

  /** The default fatal handler: shut down cleanly, then exit non-zero whatever the shutdown did. */
  private stopAndExit(code: number): void {
    this.stop()
      .catch((err: unknown) => console.error("[realtime] shutdown after fatal error failed:", err))
      .finally(() => process.exit(code))
  }

  /**
   * Channel rules are enforced for a single project. A shared instance serves many projects off one
   * database, where the channel functions (one set per database) cannot answer for any one of them
   * (P7): it says so at start, and refuses a join that asks for privacy.
   */
  private startChannelEnforcement(): void {
    if (!this.env.multiTenant) {
      this.enforcer.start()
      this.sessions?.start()
      return
    }
    console.warn(
      "[realtime] channel rules are not enforced on a shared instance; a join opened as private is refused",
    )
    console.warn("[realtime] sign-out does not reach open sockets on a shared instance")
  }

  /** The admin listener, on its own port and only when one is configured. */
  private async startAdmin(): Promise<void> {
    const adminPort = this.env.adminPort ?? null
    if (adminPort === null) return
    this.admin = new AdminServer({
      channels: this.channels,
      tap: this.tap,
      rules: this.rlsFilter,
      service: () => ({ ready: this.replication.isConnected(), reason: this.replication.unsupportedReason() }),
      connectionLimit: (projectRef) => this.connectionLimitFor(projectRef),
      secretFor: (projectRef) => this.jwtSecretFor(projectRef),
      multiTenant: this.env.multiTenant,
      broadcast: (input, projectRef) => this.studioBroadcast(input, projectRef),
      sessions: this.sessions,
    })
    await this.admin.start(adminPort, this.env.host)
  }

  /**
   * The port the public listener is bound to, which is what `env.port` asked for unless that was 0
   * (any free port), so a caller that let the OS pick can learn which one it got.
   */
  get port(): number {
    const addr = this.httpServer?.address()
    return typeof addr === "object" && addr !== null ? addr.port : this.env.port
  }

  /** The admin listener's bound port, or null when none is configured or it is not listening. */
  get adminPort(): number | null {
    return this.admin?.port ?? null
  }

  /** Resolves when the initial replication connection has settled, tests await this. */
  async waitForReplicationStartup(): Promise<void> {
    await this.replicationStartup
  }

  async stop(): Promise<void> {
    this.stopping = true
    if (this.routingCacheTimer) {
      clearInterval(this.routingCacheTimer)
      this.routingCacheTimer = null
    }
    this.tokenExpiry.clear()
    this.sessions?.stop()
    this.enforcer.stop()
    await this.topicStamps?.stop()
    await this.admin?.stop()
    await this.replication.stop()
    await this.rlsFilter.shutdown()

    if (this.wss) {
      for (const client of this.wss.clients) {
        client.close(1001, "server shutting down")
      }
      this.wss.close()
    }

    if (this.httpServer) {
      await new Promise<void>((resolve, reject) => {
        this.httpServer!.close((err) => {
          if (err) reject(err)
          else resolve()
        })
      })
    }
  }

  // ─── Connection handling ─────────────────────────────────────────────────

  private handleConnection(ws: WebSocket, req: IncomingMessage): void {
    // In multi-tenant mode, extract project ref from header or query param
    let projectRef: string | null = null
    if (this.env.multiTenant) {
      projectRef =
        projectHeader(req) ??
        new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`).searchParams.get("project") ??
        null

      if (!projectRef) {
        ws.close(4400, "Missing X-Supatype-Project header")
        return
      }

      // Check project exists and is active
      const route = this.projectRoutes.get(projectRef)
      if (!route || route.status !== "active") {
        ws.close(4404, "Project not found or inactive")
        return
      }

    }

    const limit = this.connectionLimitFor(projectRef)
    if (limit !== null && this.channels.connectionCount(projectRef) >= limit) {
      ws.close(4429, "Connection limit exceeded")
      return
    }

    // Extract JWT: in multi-tenant mode, verify against per-project secret. A socket without one
    // may connect, and must send an `auth` message before it can subscribe.
    const claims = this.extractClaims(req, this.jwtSecretFor(projectRef))

    // Held back until `greet` has judged them: a token of an ended session counts as none.
    const clientId = this.channels.addClient(ws, null, projectRef, {
      client: parseClientParam(new URL(req.url ?? "/", "http://socket.local").searchParams.get("client")),
      userAgent: boundedUserAgent(req.headers["user-agent"]),
    })

    // Closed rather than dropped back to anonymous when its token runs out, so the client knows to
    // reconnect, which resolves its token again: one holding a refreshed token comes back with it,
    // and one holding only the expired token connects unauthenticated and is not closed again.
    this.tokenExpiry.add(clientId, () => ws.close(TOKEN_EXPIRED_CLOSE, "token expired"))
    this.sessions?.add(clientId, () => ws.close(TOKEN_EXPIRED_CLOSE, SESSION_ENDED_REASON))

    // A join waits on the database, so frames are ordered per channel: see `MessageOrder`.
    const order = new MessageOrder((err) => console.error("[realtime] message handling failed:", err))
    this.greet(clientId, ws, claims, order)
    ws.on("message", (data) => {
      this.channels.noteMessage(clientId)
      const msg = parseClientMessage(String(data))
      if (msg === null) {
        this.send(ws, { type: "system", status: "error", code: "refused", message: "invalid message format" })
        return
      }
      order.run(msg.type === "auth" ? null : msg.channel, () => this.handleMessage(clientId, msg))
    })

    ws.on("close", () => {
      this.handleDisconnect(clientId)
    })

    ws.on("error", () => {
      this.handleDisconnect(clientId)
    })
  }

  /**
   * Tell a new socket whether it is authenticated. A token that names a session is asked about first,
   * and one whose session has ended counts as no token. Frames sent meanwhile wait for the answer.
   */
  private greet(clientId: string, ws: WebSocket, claims: JwtClaims | null, order: MessageOrder): void {
    if (claims === null || sessionIdOf(claims) === null) {
      this.welcome(clientId, ws, claims)
      return
    }
    order.run(null, async () => {
      const live = await this.liveClaims(claims)
      this.welcome(clientId, ws, live, live === null)
    })
  }

  /**
   * The first frame names what this server can do, so a client that needs private channels can
   * tell this server from one that would ignore the flag and admit what it believes is guarded.
   *
   * `sessionEnded` marks a socket whose token was not taken for that reason, so its client can
   * refresh: the socket is not closed, so nothing else would tell it.
   */
  private welcome(clientId: string, ws: WebSocket, claims: JwtClaims | null, sessionEnded = false): void {
    // Gone while its session was being asked about.
    if (this.channels.getClient(clientId) === undefined) return
    if (claims) this.identify(clientId, claims)
    const message = claims ? "authenticated" : "connected, send auth message to authenticate"
    const why = sessionEnded ? { code: SESSION_ENDED_CODE } : {}
    this.send(ws, { type: "system", status: "ok", message, features: SERVER_FEATURES, ...why })
  }

  /** Judge everything from now on by `claims`, until they expire or their session ends. */
  private identify(clientId: string, claims: JwtClaims): void {
    this.channels.setClientClaims(clientId, claims)
    this.tokenExpiry.watch(clientId, claims)
    this.sessions?.watch(clientId, claims)
  }

  /** `claims`, or null when their session has ended. */
  private async liveClaims(claims: JwtClaims | null): Promise<JwtClaims | null> {
    if (claims === null || this.sessions === null) return claims
    return (await this.sessions.admits(claims)) ? claims : null
  }

  /**
   * The most sockets `projectRef` may hold, or null for no limit.
   *
   * Multi-tenant: by the project's tier. Single-tenant: `CONNECTION_LIMIT`, which is how each Cloud
   * project's own realtime is limited, and unset on self-host.
   */
  private connectionLimitFor(projectRef: string | null): number | null {
    if (!this.env.multiTenant) return this.env.connectionLimit ?? null
    const tier = projectRef === null ? undefined : this.projectRoutes.get(projectRef)?.tier
    return this.env.connectionLimits[tier ?? "free"] ?? 50
  }

  /** The claims of the token the upgrade request carries, verified with `secret`. */
  private extractClaims(req: IncomingMessage, secret: SecretInput | null): JwtClaims | null {
    if (secret === null) return null
    // Try query parameter first
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`)
    const token = url.searchParams.get("token")
    if (token) {
      return verifyToken(token, secret)
    }

    // Try Authorization header
    const authHeader = req.headers.authorization
    if (authHeader?.startsWith("Bearer ")) {
      return verifyToken(authHeader.slice(7), secret)
    }

    return null
  }

  // ─── Message handling ────────────────────────────────────────────────────

  private async handleMessage(clientId: string, msg: ClientMessage): Promise<void> {
    const client = this.channels.getClient(clientId)
    // A socket told to close is not listened to: the close handshake can take half a minute, and a
    // client that ignores it would go on broadcasting as the user it was.
    if (!client || client.ws.readyState !== WebSocket.OPEN) return

    switch (msg.type) {
      case "auth":
        await this.handleAuth(clientId, client, msg.token)
        break
      case "subscribe":
        await this.handleSubscribe(clientId, client, msg)
        break
      case "unsubscribe":
        this.handleUnsubscribe(clientId, client, msg.channel)
        break
      case "presence_track":
      case "presence_untrack":
      case "broadcast":
        this.handleChannelAction(clientId, client, msg)
        break
    }
  }

  /**
   * Broadcast and presence, for a client allowed to send them.
   *
   * Refused with an error frame otherwise, the same shape subscribe refuses with, so a client
   * learns why nothing happened rather than reading silence as an empty room.
   */
  private handleChannelAction(
    clientId: string,
    client: ConnectedClient,
    msg: Extract<ClientMessage, { type: ChannelAction }>,
  ): void {
    const admitted = admitChannelAction(client, msg.channel, msg.type)
    if ("refusal" in admitted) {
      this.refuse(client, msg.channel, admitted.refusal)
      return
    }
    switch (msg.type) {
      case "presence_track":
        this.handlePresenceTrack(clientId, client, admitted.claims, msg)
        break
      case "presence_untrack":
        this.handlePresenceUntrack(clientId, client, msg.channel)
        break
      case "broadcast":
        this.handleBroadcast(clientId, client, msg)
        break
    }
  }

  /**
   * Refuses something asked of one channel, naming it. The client reads an error that names no
   * channel as about the whole socket, so a refusal without one put every healthy channel the
   * client had into CHANNEL_ERROR.
   */
  private refuse(client: ConnectedClient, channel: string, why: Refusal, ref?: string | undefined): void {
    this.send(client.ws, { type: "system", status: "error", code: why.code, message: why.message, channel, ...withRef(ref) })
  }

  private handleUnsubscribe(clientId: string, client: ConnectedClient, channel: string): void {
    const entry = this.channels.unsubscribe(clientId, channel)
    if (entry) this.announcePresence(client, channel, { joins: [], leaves: [entry] })
    this.send(client.ws, { type: "system", status: "ok", message: `unsubscribed from ${channel}` })
  }

  private async handleAuth(clientId: string, client: ConnectedClient, token: string): Promise<void> {
    const secret = this.jwtSecretFor(client.projectRef)
    const claims = await this.liveClaims(secret === null ? null : verifyToken(token, secret))
    if (claims) {
      this.identify(clientId, claims)
      this.send(client.ws, { type: "system", status: "ok", message: "authenticated" })
      // A new identity may be admitted to less than the old one was. Judged again before the next
      // frame is handled (the `auth` frame is a barrier), and closed if the database cannot say.
      // Every held channel, not only declared ones: a channel joined as the service role records no
      // declaration, and skipping it would let a socket keep the service role's rights as a user.
      await this.enforcer.recheckClient(clientId, client, { kind: "all" }, true)
    } else {
      this.send(client.ws, { type: "system", status: "error", code: "refused", message: "invalid token" })
    }
  }

  private async handleSubscribe(clientId: string, client: ConnectedClient, msg: SubscribeMessage): Promise<void> {
    // What the subscriber said, and the channel name only when they said nothing.
    //
    // Reading the table out of the channel name is a guess that happens to be right when the
    // channel is named after its table, which is what `from(table).subscribe()` produces. A client
    // naming its channel anything else got a subscription against a table no change can match, and
    // the only symptom was silence on a socket that had reported SUBSCRIBED.
    //
    // The fallback stays for clients that predate `table` being sent at all: an old client and a
    // new server behave exactly as they did.
    const target = ChannelManager.resolveTarget(msg)
    const rejoin = sameTableJoin(client.subscriptions.get(msg.channel), target)
    const epoch = this.enforcer.epoch
    const grant = await this.authorizeJoin(clientId, client, msg)
    if (grant === null) return
    const wantsRows = msg.changes !== false
    const checked: JoinCheck = wantsRows
      ? await this.checkJoin(target, {
        wantPosition: rejoin === undefined,
        checkTable: isCheckedRowJoin(msg),
        role: client.claims ? (client.claims.role ?? "authenticated") : null,
      })
      : { refusal: null }
    if (checked.refusal !== null) {
      this.refuse(client, msg.channel, refusal("refused", checked.refusal), msg.ref)
      return
    }

    const startLsn = rejoin === undefined ? checked.startLsn : rejoin.startLsn
    const subscription: Subscription = {
      channel: msg.channel,
      ...target,
      event: msg.event ?? "*",
      filter: msg.filter ?? {},
      ...(startLsn !== undefined && { startLsn }),
      ...(!wantsRows && { withoutRows: true as const }),
      access: grant,
    }

    this.channels.subscribe(clientId, subscription)
    this.send(client.ws, { type: "system", status: "ok", message: `subscribed to ${msg.channel}`, ...withRef(msg.ref) })
    this.sendPresenceState(client, msg.channel)
    // A re-check that ran while this join was being decided did not see it. Judge it once more now
    // rather than let a revocation that landed in that gap wait for the next backstop.
    if (epoch !== this.enforcer.epoch) void this.enforcer.recheckClient(clientId, client, { kind: "declared" }, false)
  }

  /**
   * What the caller may do on the channel a join names, or null when the join was refused (and the
   * client told). The local checks come first, then the channel's rules.
   *
   * A join refused on a channel the socket already holds ends that membership: the refusal is the
   * current answer, and keeping the old subscription would keep what it just lost.
   */
  private async authorizeJoin(clientId: string, client: ConnectedClient, msg: SubscribeMessage): Promise<ChannelGrant | null> {
    const local = this.subscribeRefusal(client, msg.filter)
    if (local !== null) {
      this.refuse(client, msg.channel, refusal("refused", local), msg.ref)
      return null
    }
    const decision = await this.guard.authorizeJoin(client.claims, msg.channel, msg.private === true)
    if (decision.admitted) return decision.grant
    this.enforcer.dropMembership(clientId, client, msg.channel)
    this.refuse(client, msg.channel, decision, msg.ref)
    return null
  }

  /** Why a join is refused, or null when it is accepted. */
  private subscribeRefusal(client: ConnectedClient, filter: Record<string, string> | undefined): string | null {
    if (this.env.secureChannels && !client.claims) return "authenticate before subscribing"
    // Refused rather than stored. A condition the matcher cannot read used to be skipped, which
    // widened the subscription to every row the other conditions let through.
    const unreadable = unreadableCondition(filter ?? {})
    if (unreadable === null) return null
    return `invalid filter ${unreadable}: expected column=op.value with op one of eq, neq, gt, gte, lt, lte`
  }

  /**
   * What the database says about a join for `target`: why it is refused, and where in the WAL it
   * starts. Both are asked only while replication holds a connection: with no database there is
   * nothing to ask, and a join is acknowledged as it always was, to deliver once it is back. An
   * answer that fails is treated as unknown, as before these checks: refusing would turn a database
   * hiccup into a channel error the client has to notice and retry.
   *
   * 0.9.2 release test (N-FF5): a misspelt table, or the right table in the wrong schema, was
   * acknowledged, and the client reported SUBSCRIBED on a channel that stayed silent for good. Not
   * asked on a shared instance: its database holds every project's schemas, and an answer would
   * tell one project which tables another has.
   *
   * Only a join that asks for row changes (`checkTable`) has its table checked. Every join names
   * one, and a broadcast or presence channel names whatever its channel name reads as (R2-RB2).
   *
   * N-S5: a join heard changes committed before it, decoded after it. See `committedBefore`. Not
   * read for a rejoin on the same table (`wantPosition` false), which keeps the position it had.
   */
  private async checkJoin(
    { schema, table }: { schema: string; table: string },
    { wantPosition, checkTable, role }: { wantPosition: boolean; checkTable: boolean; role: string | null },
  ): Promise<JoinCheck> {
    if (!this.replication.isConnected()) return { refusal: null }
    const [refusal, position] = await Promise.allSettled([
      this.env.multiTenant || !checkTable ? Promise.resolve(null) : this.tableRefusal(schema, table, role),
      wantPosition ? this.sharedWalPosition() : Promise.resolve(null),
    ])
    const text = position.status === "fulfilled" ? position.value : null
    const startLsn = text === null ? null : lsnValue(text)
    return {
      refusal: refusal.status === "fulfilled" ? refusal.value : null,
      ...(startLsn !== null && { startLsn }),
    }
  }

  /**
   * Why a row join for `schema.table` is refused: the table does not exist, is not a table, or the
   * subscriber's `role` cannot read it, so every change would be withheld (R2-S8). The service role
   * reads every table, and a subscriber with no token is judged at delivery as before.
   */
  private async tableRefusal(schema: string, table: string, role: string | null): Promise<string | null> {
    const refusal = relationRefusal(schema, table, await this.rlsFilter.relationKind(schema, table))
    if (refusal !== null || role === null || role === "service_role") return refusal
    if (await this.rlsFilter.canRead(role, schema, table)) return null
    return `role ${role} cannot read ${schema}.${table}, so none of its changes would reach this channel`
  }

  /**
   * The WAL insert position, one query for every join that asks while it is in flight. A join that
   * shares an earlier join's read starts a little earlier than it would have, so it can only be
   * owed more, never withheld something it should hear.
   */
  private sharedWalPosition(): Promise<string | null> {
    this.walPositionRead ??= this.rlsFilter.walPosition().finally(() => {
      this.walPositionRead = null
    })
    return this.walPositionRead
  }

  /**
   * Tell a client that just joined `channel` who is already tracked there.
   *
   * Presence used to be announced only as it changed, so a member learned of everyone who joined
   * after it and of nobody who was there first: three people in a lobby read "3 here", "2 here"
   * and "1 here". The members already present arrive as joins, the same frame every later change
   * uses, which is what Supabase's `presence_state` does for its newcomers. Sent after the join is
   * accepted, so the client already holds the channel the frame names.
   */
  private sendPresenceState(client: ConnectedClient, channel: string): void {
    const joins = this.channels.getPresence(channel, client.projectRef)
    if (joins.length === 0) return
    this.send(client.ws, { type: "presence", channel, joins, leaves: [] })
  }

  private handleDisconnect(clientId: string): void {
    this.tokenExpiry.remove(clientId)
    this.sessions?.remove(clientId)
    const client = this.channels.removeClient(clientId)
    if (!client) return

    // Broadcast presence leaves for any channels this client was in
    for (const [channel, entry] of client.presence) {
      this.announcePresence(client, channel, { joins: [], leaves: [entry] })
    }
  }

  // ─── Presence ────────────────────────────────────────────────────────────

  /** Tell every member of `channel` in `client`'s project who joined and who left. */
  private announcePresence(
    client: ConnectedClient,
    channel: string,
    change: { joins: PresenceEntry[]; leaves: PresenceEntry[] },
  ): void {
    const frame = JSON.stringify({ type: "presence", channel, ...change } satisfies ServerMessage)
    const members = this.channels.getChannelClients(channel, client.projectRef)
    for (const { client: other } of members) {
      this.sendFrame(other.ws, frame)
    }
    this.channels.touchChannel(channel, client.projectRef)
    if (this.tap.active) this.tapPresence(channel, change, members.length)
  }

  private tapPresence(
    channel: string,
    change: { joins: PresenceEntry[]; leaves: PresenceEntry[] },
    recipients: number,
  ): void {
    for (const entry of change.joins) this.tap.presence({ channel, kind: "join", userId: entry.user_id, recipients })
    for (const entry of change.leaves) this.tap.presence({ channel, kind: "leave", userId: entry.user_id, recipients })
  }

  private handlePresenceTrack(
    clientId: string,
    client: ConnectedClient,
    claims: JwtClaims,
    msg: PresenceTrackMessage,
  ): void {
    // The verified subject is written last, so a payload carrying its own `user_id` cannot
    // replace it. Spread the other way round, any member could appear as any other.
    const entry: PresenceEntry = { ...msg.payload, user_id: presenceKey(claims) }

    this.channels.trackPresence(clientId, msg.channel, entry)
    this.announcePresence(client, msg.channel, { joins: [entry], leaves: [] })
  }

  private handlePresenceUntrack(
    clientId: string,
    client: ConnectedClient,
    channel: string,
  ): void {
    const entry = this.channels.untrackPresence(clientId, channel)
    if (!entry) return

    this.announcePresence(client, channel, { joins: [], leaves: [entry] })
    this.send(client.ws, { type: "system", status: "ok", message: `presence untracked from ${channel}` })
  }

  // ─── Broadcast ───────────────────────────────────────────────────────────

  private handleBroadcast(
    senderClientId: string,
    sender: ConnectedClient,
    msg: BroadcastMessage,
  ): void {
    // The send rule's event and payload checks: no table is needed, so no database call is made.
    const subscription = sender.subscriptions.get(msg.channel)
    const declaration = subscription?.access?.declaration ?? null
    if (!sendChecksAdmit(this.guard.sendChecksFor(declaration), msg.event, msg.payload)) {
      const message = refusals.payload(msg.event, msg.channel, declaration ?? "this channel")
      this.refuse(sender, msg.channel, refusal("payload_refused", message))
      return
    }
    this.fanOutBroadcast(msg, sender.projectRef, senderClientId)
  }

  /**
   * Tell the members of a topic's or queue's channel that it was stamped. The payload is the
   * database's `schema.topic`; one that names nothing of the topics or queues schema is ignored. The
   * nudge carries no data, so who hears it is who joined, and joining was judged by its own rule.
   */
  private wakeStamped(payload: string): void {
    const channel = channelOfStamp(payload)
    if (channel === null) return
    this.fanOutBroadcast({ channel, event: STAMPED_EVENT, payload: { ...STAMPED_PAYLOAD } }, null, null)
  }

  /** A broadcast from the Studio tester: every member hears it, since no socket sent it. */
  private studioBroadcast(input: BroadcastInput, projectRef: string | null): number {
    return this.fanOutBroadcast(input, projectRef, null)
  }

  /**
   * Send a broadcast to every member of its channel but its sender, and return how many it reached.
   *
   * The one fan-out for client broadcasts and the Studio tester, so a test broadcast reaches exactly
   * who a client's would. The frame is serialised once, not once per member.
   */
  private fanOutBroadcast(
    msg: { channel: string; event: string; payload: Record<string, unknown> },
    projectRef: string | null,
    senderClientId: string | null,
  ): number {
    const { channel, event, payload } = msg
    const frame = JSON.stringify({ type: "broadcast", channel, event, payload } satisfies ServerMessage)
    let recipients = 0
    for (const { clientId, client } of this.channels.getChannelClients(channel, projectRef)) {
      if (clientId === senderClientId) continue
      if (this.sendFrame(client.ws, frame)) recipients++
    }
    this.channels.touchChannel(channel, projectRef)
    if (this.tap.active) {
      this.tap.broadcast({
        channel,
        event,
        origin: senderClientId === null ? "studio" : "client",
        senderConnectionId: senderClientId,
        recipients,
        frame: recipients > 0 ? frame : null,
        payload,
      })
    }
    return recipients
  }

  // ─── WAL change processing ──────────────────────────────────────────────

  /**
   * Tell every channel that receives row changes that some were skipped.
   *
   * The slot carries the whole database and what was skipped was never decoded, so which tables it
   * touched is not known: every such channel is told, once each. It is a notice with status `ok`,
   * not a refusal. The channel is still joined, and a client that predates the code ignores it.
   */
  private announceSkippedChanges(): void {
    for (const [, client] of this.channels.entries()) {
      for (const subscription of client.subscriptions.values()) {
        if (subscription.withoutRows) continue
        this.send(client.ws, {
          type: "system",
          status: "ok",
          code: CHANGES_SKIPPED,
          message: "changes were skipped and were not delivered; read the data again",
          channel: subscription.channel,
        })
      }
    }
  }

  /**
   * Deliver one WAL change to every subscriber allowed to see it.
   *
   * Called for each change replication decodes; public so an embedder or a test can feed changes
   * without a replication slot.
   */
  async dispatchChange(change: WalChange): Promise<void> {
    if (isOutboxChange(change)) {
      await this.deliverOutbox(change)
      return
    }
    this.enforcer.noteChange(change)
    const subscribers = this.subscribersOf(change)
    if (subscribers.length === 0) return

    // The inspector, when one is open. With none, this is the whole of its cost.
    const record = this.tap.active
      ? this.tap.begin(change, subscribers.map((s) => s.subscription.channel))
      : null

    const masked = await this.rlsFilter.maskedColumns(change.schema, change.table)

    for (const { clientId, client, subscription } of subscribers) {
      await this.deliverIfVisible(clientId, client, subscription, change, masked, record)
    }
    if (record) this.tap.end(record)
  }

  /**
   * A broadcast a function in the database sent (`_supatype.realtime_send`), delivered to the
   * channel's members: everyone the channel's join rule admitted, since a subscription exists only
   * for them, and no socket as its sender because none sent it.
   *
   * The outbox is never forwarded as a row change to anyone, whatever role subscribed to it, and on
   * a shared instance it is not delivered at all (private channels are not available there).
   */
  private async deliverOutbox(change: WalChange): Promise<void> {
    if (this.env.multiTenant) return
    const broadcast = outboxBroadcast(change)
    if (broadcast === null) return
    // Only the stamp listener speaks on a topic or queue channel, never a function in the database.
    if (reservedChannel(broadcast.channel) !== null) return
    const holders = this.channels.getChannelClients(broadcast.channel, null)
    const grants = holders.map(({ client }) => client.subscriptions.get(broadcast.channel)?.access)
    if (!(await this.guard.mayDeliverFromDatabase(broadcast.channel, grants))) return
    this.fanOutBroadcast(broadcast, null, null)
  }

  /**
   * Who subscribes to the change's table. A shared instance reads the project from the schema
   * (legacy shared: the schema name is the project ref) and never forwards internal schemas.
   */
  private subscribersOf(change: WalChange): SubscriberEntry[] {
    if (!this.env.multiTenant) return this.channels.getSubscribers(change.schema, change.table)
    if (isInternalSchema(change.schema)) return []
    return this.channels.getSubscribersForProject(change.schema, change.table, change.schema)
  }

  /**
   * Decide whether one subscriber gets one change, and send it masked.
   *
   * Shared by both dispatch paths on purpose. The ordering here is security-relevant, the
   * subscriber's column filter must not be matched against values they may not read, and
   * two copies of it would be two chances to get it wrong.
   */
  private async deliverIfVisible(
    clientId: string,
    client: ConnectedClient,
    subscription: Subscription,
    change: WalChange,
    masked: Set<string>,
    record: ChangeRecord | null,
  ): Promise<void> {
    // Cheap pass before the round trip, valid only when the filter names nothing
    // restricted. Filters that do are matched against the masked record instead, because
    // "did I receive this event" would otherwise answer a question about a hidden value.
    if (
      committedBefore(change, subscription.startLsn) ||
      (subscription.event !== "*" && subscription.event !== change.event) ||
      (filterIsMaskSafe(subscription.filter, masked) && !matchesFilter(change, subscription.filter))
    ) {
      record?.unmatched()
      return
    }

    // Row visibility plus field masking, what comes back is already masked, or nothing.
    const verdict = await this.rlsFilter.judgeForDelivery(client.claims, change)
    if ("refused" in verdict) {
      this.rlsFilter.logRefusal(client.claims, change, verdict.refused)
      record?.refused(clientId, subscription.channel, verdict.refused)
      return
    }
    const visible = verdict.send

    // Authoritative filter pass, against what this subscriber is actually allowed to see.
    if (!matchesFilter(visible, subscription.filter)) {
      record?.unmatched()
      return
    }

    const frame = this.send(client.ws, {
      type: "change",
      channel: subscription.channel,
      event: change.event,
      payload: { old: visible.oldRecord, new: visible.newRecord },
      ...(Object.keys(visible.exactColumns).length > 0
        ? { exactColumns: visible.exactColumns }
        : {}),
      timestamp: change.commitTimestamp,
    })
    if (frame === null) return
    this.channels.touchChannel(subscription.channel, client.projectRef)
    record?.delivered({ connectionId: clientId, channel: subscription.channel, frame, visible, redacted: verdict.redacted })
  }

  /** Send `msg`, returning the frame it sent, or null when the socket was not open. */
  private send(ws: ClientSocket, msg: ServerMessage): string | null {
    const frame = JSON.stringify(msg)
    return this.sendFrame(ws, frame) ? frame : null
  }

  /** Send an already-serialised frame, reporting whether the socket was open to take it. */
  private sendFrame(ws: ClientSocket, frame: string): boolean {
    if (ws.readyState !== WebSocket.OPEN) return false
    ws.send(frame)
    return true
  }

  // ─── Multi-tenant helpers ───────────────────────────────────────────────

  /**
   * Refresh the local routing table cache from the control plane.
   * The routing table contains per-project JWT secrets and tier info.
   */
  private async refreshRoutingTable(): Promise<void> {
    if (!this.env.routingTableUrl) return

    try {
      const res = await fetch(this.env.routingTableUrl)
      if (!res.ok) {
        console.error(`[realtime] routing table refresh failed: ${res.status}`)
        return
      }

      const data = await res.json()
      if (!isRoutingTable(data)) {
        console.error("[realtime] routing table refresh failed: the answer is not a routing table")
        return
      }
      const newRoutes = new Map<string, ProjectRoute>()
      for (const route of data.routes) {
        newRoutes.set(route.ref, route)
      }
      this.projectRoutes = newRoutes
    } catch (err) {
      console.error("[realtime] routing table refresh error:", err)
    }
  }

  /**
   * The secret a client's tokens are verified with: its project's on a shared instance.
   *
   * The `auth` message used to verify against the instance-wide secret even in multi-tenant mode,
   * so a client of one project could authenticate with a token that project never issued.
   */
  private jwtSecretFor(projectRef: string | null): SecretInput | null {
    if (!this.env.multiTenant) return parseJwtSecrets(this.env.jwtSecret, this.env.jwtSecretPrevious)
    if (projectRef === null) return null
    return this.projectRoutes.get(projectRef)?.jwtSecret ?? null
  }
}
