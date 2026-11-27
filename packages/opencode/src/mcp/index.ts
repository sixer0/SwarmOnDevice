import path from "node:path"
import { pathToFileURL } from "node:url"
import { isDeepStrictEqual } from "node:util"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { ConfigV1 } from "@opencode-ai/core/v1/config/config"
import { serviceUse } from "@opencode-ai/core/effect/service-use"
import { Client, type ClientOptions } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js"
import {
  ListRootsRequestSchema,
  type LoggingMessageNotification,
  McpError,
  LoggingMessageNotificationSchema,
  type Tool as MCPToolDef,
  ToolListChangedNotificationSchema,
} from "@modelcontextprotocol/sdk/types.js"
import { Config } from "@/config/config"
import { ConfigMCPV1 } from "@opencode-ai/core/v1/config/mcp"
import { NamedError } from "@opencode-ai/core/util/error"
import { InstallationVersion } from "@opencode-ai/core/installation/version"
import { withTimeout } from "@/util/timeout"
import { withoutPaths } from "@/util/log-path"
import { withoutServerCredentials } from "@/util/server-credentials"
import { FSUtil } from "@opencode-ai/core/fs-util"
import { McpOAuthPendingProvider, McpOAuthProvider, OAUTH_CALLBACK_PATH } from "./oauth-provider"
import { McpOAuthCallback } from "./oauth-callback"
import { McpAuth } from "./auth"
import { EventV2Bridge } from "@/event-v2-bridge"
import { TuiEvent } from "@/server/tui-event"
import { Cause, Effect, Exit, Layer, Context, Schema, Stream } from "effect"
import { EffectBridge } from "@/effect/bridge"
import { InstanceState } from "@/effect/instance-state"
import { ChildProcess, ChildProcessSpawner } from "effect/unstable/process"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { McpCatalog } from "./catalog"
import { DATUM_STUDIO_MCP, DatumStudioMcp } from "./datum-studio"
import { McpEvent } from "@opencode-ai/schema/mcp-event"
import { McpBrowser } from "./browser"
import { GRAFT_BUILD_TIMEOUT_MS, GRAFT_MCP_NAME, planGraftBuild, recordGraftBuildFailure, runGraftBuild } from "./graft-build"

const DEFAULT_TIMEOUT = 30_000

/** F2/F2b (1.3.2): the most bytes a squashed cause or an unavailable reason may hold in a log line. */
const LOG_TEXT_MAX_BYTES = 200

/** F4 (1.3.2): what one line of a local child's stderr may hold, and how many lines reach the log per client. */
const STDERR_LINE_MAX_BYTES = 500
const STDERR_MAX_LINES = 1_000

/**
 * F2/F2b/F4 (1.3.2): text from outside this process on its way into a log line. Causes and stderr carry absolute paths
 * (home folder, user name), so they go through the one scrubber the house uses for that (`util/log-path.ts:22`, the
 * shape at `server/routes/instance/httpapi/handlers/project.ts:50`) and are cut to a byte cap.
 *
 * NB-1 (row 24): `withoutPaths` is a path scrubber and touches nothing else, so credential shapes are masked here as
 * well. A local child's stderr and a provider's connect error are both written by code this process does not control,
 * and from 1.3.2 they are persisted rather than discarded — relying on each child to self-redact was the security
 * review's one substantive finding. Masking runs before the byte cut, so a cut cannot leave a secret prefix behind.
 */
function logText(value: string, maxBytes: number) {
  const masked = maskCredentials(withoutPaths(value))
  if (Buffer.byteLength(masked) <= maxBytes) return masked
  return Buffer.from(masked).subarray(0, maxBytes).toString()
}

/** NB-1: the placeholder a masked credential leaves behind, shaped so a reader knows something was removed on purpose. */
const REDACTED = "[redacted]"

/**
 * NB-1 (row 24): the credential shapes worth masking in text this process did not write. Deliberately narrow: each one
 * needs either an authentication keyword or an explicit assignment to fire, so the diagnostics that matter here
 * (`BRIDGE_START pid=1`, `HOST_UNREACHABLE port=57302`, `TOKEN_REJECTED status=401`) pass through untouched, and the
 * fourth rule catches the long opaque run that has no label on it at all.
 */
function maskCredentials(value: string) {
  let text = value
  // An `Authorization` header may carry its scheme; the scheme word stays so the line still says what kind of secret
  // it was, and the value goes.
  text = text.replace(
    /(\b(?:proxy-)?authorization["']?\s*[:=]\s*)((?:bearer|basic|digest|ntlm|token)\s+)?[^\s,;]+/gi,
    `$1$2${REDACTED}`,
  )
  // A scheme on its own, with no header name in front of it.
  text = text.replace(/(\b(?:bearer|basic|digest)\s+)[A-Za-z0-9._~+\/=-]{6,}/gi, `$1${REDACTED}`)
  // Named assignments, quoted or bare.
  text = text.replace(
    /(\b(?:x-api-key|api[-_]?key|apikey|client[-_]?secret|access[-_]?token|refresh[-_]?token|secret|password|passwd|token)\b["']?\s*[:=]\s*)("([^"\\]*)("|$)|'([^'\\]*)('|$)|[^\s,;]+)/gi,
    `$1${REDACTED}`,
  )
  // Credentials embedded in a URL.
  text = text.replace(/(:\/\/)([^/@\s:]+):([^@/\s]+)@/g, `$1$2:${REDACTED}@`)
  // A long opaque run with no label on it at all: mixed case and digits over 40+ characters of base64 alphabet.
  return text.replace(
    /\b(?=[A-Za-z0-9+/]{40,}\b)(?=[A-Za-z0-9+/]*[0-9])(?=[A-Za-z0-9+/]*[a-z])(?=[A-Za-z0-9+/]*[A-Z])[A-Za-z0-9+/]{40,}={0,2}\b/g,
    REDACTED,
  )
}

/** F2 (1.3.2): what a squashed cause says, in the same words the failed status carries. */
function causeText(cause: Cause.Cause<unknown>) {
  const error = Cause.squash(cause)
  return error instanceof Error ? error.message : String(error)
}

/**
 * F4 (1.3.2, moved by row 16b on review finding F-N1): one logger line per stderr record from a local child, so
 * `BRIDGE_START`, `HOST_UNREACHABLE` and `TOKEN_REJECTED` stop being lost (12c §C). The line cap and the per-client
 * count cap bound what one child can write into `opencode.log`; past the count cap the drain continues and only one
 * summary line is written, because stopping the drain would refill the pipe and block the child (row 18 §4).
 *
 * Raw stderr carries no protocol level, unlike the fields `serverLog` switches on further down, so records log at INFO.
 * F-N7: a failed read now says so once instead of ending the drain in silence.
 */
function stderrLog(name: string, stream: AsyncIterable<Uint8Array>) {
  let lines = 0
  return Stream.fromAsyncIterable(stream, (cause) => new Error(String(cause))).pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runForEach((line) =>
      Effect.gen(function* () {
        if (line.length === 0) return
        if (lines === STDERR_MAX_LINES) {
          lines++
          return yield* Effect.logWarning("MCP server stderr truncated", { server: name, limit: STDERR_MAX_LINES })
        }
        if (lines > STDERR_MAX_LINES) return
        lines++
        yield* Effect.logInfo("MCP server stderr", { server: name, line: logText(line, STDERR_LINE_MAX_BYTES) })
      }),
    ),
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.void
        : Effect.logWarning("MCP server stderr reader stopped", {
            server: name,
            error: logText(causeText(cause), LOG_TEXT_MAX_BYTES),
          }),
    ),
  )
}

/**
 * M-02 (1.2.6 row 54c, register N-052): when the built-in datum-studio server's stdio bridge ends (it exits 3 after a
 * host restart or descriptor change it could not follow), opencode starts it again this many times and retries the
 * call that was pending once. The budget comes back only after the new bridge has answered a call, so a bridge that
 * keeps ending is never restarted in a loop. Other servers are unchanged (failed "Connection closed").
 */
export const BUILTIN_MCP_RECONNECT_ATTEMPTS = 1

/** M-02: the SDK's error for a call whose transport closed (pending: ConnectionClosed; sent after close: "Not connected"). */
/**
 * C19e (1.2.6 row FX-3): true only when the request never left this client. The SDK rejects with a plain
 * "Not connected" before it writes anything (no transport, or a stdio transport without a process). A call that ends
 * with McpError ConnectionClosed was pending, so the old bridge may already have delivered it to the host.
 */
function neverSent(error: unknown) {
  return error instanceof Error && !(error instanceof McpError) && error.message === "Not connected"
}
const CLIENT_OPTIONS = {
  capabilities: {
    // https://github.com/anomalyco/opencode/issues/11948
    // sampling: {},
    // https://github.com/anomalyco/opencode/issues/23066
    // elicitation: {},
    // https://github.com/anomalyco/opencode/issues/2308
    roots: {},
    // https://github.com/anomalyco/opencode/issues/28567
    // tasks: {},
  },
} satisfies ClientOptions

export const Resource = Schema.Struct({
  name: Schema.String,
  uri: Schema.String,
  description: Schema.optional(Schema.String),
  mimeType: Schema.optional(Schema.String),
  client: Schema.String,
}).annotate({ identifier: "McpResource" })
export type Resource = Schema.Schema.Type<typeof Resource>

export const ToolsChanged = McpEvent.ToolsChanged

export const BrowserOpenFailed = McpEvent.BrowserOpenFailed

export const Failed = NamedError.create("MCPFailed", {
  name: Schema.String,
})

export class NotFoundError extends Schema.TaggedErrorClass<NotFoundError>()("MCP.NotFoundError", {
  name: Schema.String,
}) {}

/**
 * Row 7 (1.3.3, MC-2 item 1): a server that gave tools to this instance has none now, after the reconnect in flight
 * (if any) was awaited. `tools()` ends with this instead of returning a list without that server, so no model step
 * runs without tools it had a moment ago (the reproduced MC-1 trigger: hang trace `zeroToolServers=datum-studio`).
 *
 * It is raised as a defect (`Effect.die`), which keeps `Interface.tools` and its three callers unchanged; read it back
 * from a cause or a caught value with `toolsUnavailable`. The session ends the step with `tools-unavailable:<server>`.
 */
export class ToolsUnavailableError extends Schema.TaggedErrorClass<ToolsUnavailableError>()(
  "MCP.ToolsUnavailableError",
  {
    server: Schema.String,
  },
) {
  override get message() {
    return `MCP server ${this.server} has no tools after reconnect`
  }
}

/** Row 7: the `ToolsUnavailableError` inside a cause, a squashed error or a thrown value, if that is what it is. */
export function toolsUnavailable(input: unknown): ToolsUnavailableError | undefined {
  if (input instanceof ToolsUnavailableError) return input
  if (!Cause.isCause(input)) return undefined
  for (const reason of input.reasons) {
    const value = Cause.isFailReason(reason) ? reason.error : Cause.isDieReason(reason) ? reason.defect : undefined
    if (value instanceof ToolsUnavailableError) return value
  }
  return undefined
}

/**
 * Row 7: the longest `tools()` waits for a reconnect in flight when the server sets no `timeout` of its own. The wait
 * is the server's connect timeout (`mcp.timeout`, else this), the same bound `create` gives the connect itself; the
 * register names no constant for it. A reconnect that is still running when the wait ends counts as lost tools.
 */
const TOOLS_RECONNECT_WAIT_MS = DEFAULT_TIMEOUT

type MCPClient = Client

function createClient(directory: string) {
  // Register U02 (class change, target `swarm`): the MCP client identity sent in initialize params.
  // Row 58 left this site because U02's Verify cell names v1 row 37, which AD-17 re-points at test
  // rows 100-102, so no code row claimed it; it is applied here because the file is row 42's area.
  const client = new Client({ name: "swarm", version: InstallationVersion }, CLIENT_OPTIONS)
  client.setRequestHandler(ListRootsRequestSchema, () =>
    Promise.resolve({ roots: [{ uri: pathToFileURL(directory).href }] }),
  )
  return client
}

const StatusConnected = Schema.Struct({ status: Schema.Literal("connected") }).annotate({
  identifier: "MCPStatusConnected",
})
const StatusDisabled = Schema.Struct({ status: Schema.Literal("disabled") }).annotate({
  identifier: "MCPStatusDisabled",
})
const StatusFailed = Schema.Struct({ status: Schema.Literal("failed"), error: Schema.String }).annotate({
  identifier: "MCPStatusFailed",
})
const StatusNeedsAuth = Schema.Struct({ status: Schema.Literal("needs_auth") }).annotate({
  identifier: "MCPStatusNeedsAuth",
})
const StatusNeedsClientRegistration = Schema.Struct({
  status: Schema.Literal("needs_client_registration"),
  error: Schema.String,
}).annotate({ identifier: "MCPStatusNeedsClientRegistration" })

export const Status = Schema.Union([
  StatusConnected,
  StatusDisabled,
  StatusFailed,
  StatusNeedsAuth,
  StatusNeedsClientRegistration,
]).annotate({ identifier: "MCPStatus", discriminator: "status" })
export type Status = Schema.Schema.Type<typeof Status>

// Store transports for OAuth servers to allow finishing auth
type TransportWithAuth = StreamableHTTPClientTransport | SSEClientTransport
const pendingOAuthTransports = new Map<string, { transport: TransportWithAuth; provider?: McpOAuthPendingProvider }>()

// Prompt cache types
type PromptInfo = Awaited<ReturnType<MCPClient["listPrompts"]>>["prompts"][number]
type ResourceInfo = Awaited<ReturnType<MCPClient["listResources"]>>["resources"][number]
type ResourceTemplateInfo = Awaited<ReturnType<MCPClient["listResourceTemplates"]>>["resourceTemplates"][number]
type McpEntry = NonNullable<ConfigV1.Info["mcp"]>[string]

function isMcpConfigured(entry: McpEntry): entry is ConfigMCPV1.Info {
  return typeof entry === "object" && entry !== null && "type" in entry
}

/**
 * Config does not record which file an `mcp` entry came from, so origin is proven by comparison: the entry in
 * effect must equal the global one. A project override of any field, a custom config, managed config, or a
 * runtime `add` breaks the equality and the server counts as project. Unknown transport counts as remote.
 */
function sourceOf(
  name: string,
  added: McpEntry | undefined,
  effective: McpEntry | undefined,
  global: McpEntry | undefined,
): Source {
  const entry = added ?? effective
  return {
    server: name,
    transport: entry && isMcpConfigured(entry) && entry.type === "local" ? "local" : "remote",
    origin:
      !added && effective !== undefined && global !== undefined && isDeepStrictEqual(effective, global)
        ? "global"
        : "project",
  }
}

/** SEC-13 (1.2.6 row 56a): the built-in datum-studio entry of this process (undefined outside the app). */
function builtinStudioEntry(): Readonly<Record<string, unknown>> | undefined {
  return DatumStudioMcp.builtin(DatumStudioMcp.current())[DATUM_STUDIO_MCP]
}

/** SEC-13 (1.2.6 row 56a): the refusal for a server name, or undefined when it may load / be added. */
function serverRefusal(name: string, mcp: ConfigMCPV1.Info, at: "load" | "add") {
  return McpCatalog.serverRefusal(name, mcp as Readonly<Record<string, unknown>>, builtinStudioEntry(), at)
}

function remoteURL(value: string) {
  if (URL.canParse(value)) return new URL(value)
}

interface CreateResult {
  mcpClient?: MCPClient
  status: Status
  defs?: MCPToolDef[]
  instructions?: string
}

interface AuthResult {
  authorizationUrl: string
  oauthState: string
  client?: MCPClient
}

// --- Effect Service ---

interface State {
  config: Record<string, ConfigMCPV1.Info>
  status: Record<string, Status>
  clients: Record<string, MCPClient>
  defs: Record<string, MCPToolDef[]>
  instructions: Record<string, string>
  /** M-02: automatic reconnects of the built-in server since its bridge last answered a call. */
  reconnects: Record<string, number>
  /** M-02: the reconnect in flight, which a pending call waits for before its one retry. */
  reconnecting: Record<string, Promise<MCPClient | undefined> | undefined>
  /**
   * Row 7: servers that have had at least one tool in this instance. Cleared when the person disconnects the server or
   * the live server itself announces an empty list; a closed connection does not clear it.
   */
  offered: Record<string, true>
  /** U20 / M12 CR-1: aborts a background graft build when the instance closes. */
  builds: AbortController
}

export interface ServerInstructions {
  name: string
  instructions: string
  tools: string[]
}

/**
 * Where a server's config came from. `global` only when the entry in effect is exactly the one in the user's
 * global config; anything a project file, a custom config, or a runtime `add` set or changed is `project`.
 */
export type Origin = "global" | "project"

/** Which server a tool belongs to, as permission requests report it (U11 rule 5). */
export interface Source {
  readonly server: string
  readonly transport: "local" | "remote"
  readonly origin: Origin
}

/** An MCP tool in its native shape; consumers adapt it to their own tool format. */
export interface McpTool {
  /** Shared cached definition; consumers must copy rather than mutate it. */
  readonly def: MCPToolDef
  readonly client: MCPClient
  readonly timeout?: number
  /** Absent means unknown, and readers treat unknown as `project`. */
  readonly source?: Source
}

export interface Interface {
  readonly status: () => Effect.Effect<Record<string, Status>>
  readonly clients: () => Effect.Effect<Record<string, MCPClient>>
  readonly instructions: () => Effect.Effect<ServerInstructions[]>
  readonly tools: () => Effect.Effect<Record<string, McpTool>>
  readonly prompts: () => Effect.Effect<Record<string, PromptInfo & { client: string }>>
  readonly resources: (clientName?: string) => Effect.Effect<Record<string, ResourceInfo & { client: string }>>
  readonly resourceTemplates: (
    clientName?: string,
  ) => Effect.Effect<Record<string, ResourceTemplateInfo & { client: string }>>
  readonly add: (name: string, mcp: ConfigMCPV1.Info) => Effect.Effect<{ status: Record<string, Status> | Status }>
  readonly connect: (name: string) => Effect.Effect<void, NotFoundError>
  readonly disconnect: (name: string) => Effect.Effect<void, NotFoundError>
  readonly getPrompt: (
    clientName: string,
    name: string,
    args?: Record<string, string>,
  ) => Effect.Effect<Awaited<ReturnType<MCPClient["getPrompt"]>> | undefined>
  readonly readResource: (
    clientName: string,
    resourceUri: string,
  ) => Effect.Effect<Awaited<ReturnType<MCPClient["readResource"]>> | undefined>
  readonly startAuth: (
    mcpName: string,
  ) => Effect.Effect<{ authorizationUrl: string; oauthState: string }, NotFoundError>
  readonly authenticate: (
    mcpName: string,
    onAuthorization?: (authorizationUrl: string) => void,
  ) => Effect.Effect<Status, NotFoundError>
  readonly finishAuth: (mcpName: string, authorizationCode: string) => Effect.Effect<Status, NotFoundError>
  readonly removeAuth: (mcpName: string) => Effect.Effect<void>
  readonly supportsOAuth: (mcpName: string) => Effect.Effect<boolean, NotFoundError>
  readonly hasStoredTokens: (mcpName: string) => Effect.Effect<boolean>
  readonly getAuthStatus: (mcpName: string) => Effect.Effect<AuthStatus>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/MCP") {}

export const use = serviceUse(Service)

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const auth = yield* McpAuth.Service
    const events = yield* EventV2Bridge.Service
    const browser = yield* McpBrowser.Service

    type Transport = StdioClientTransport | StreamableHTTPClientTransport | SSEClientTransport

    /**
     * Connect a client via the given transport with resource safety:
     * on failure the transport is closed; on success the caller owns it.
     */
    const connectTransport = Effect.fn("MCP.connectTransport")(function* (transport: Transport, timeout: number) {
      const directory = yield* InstanceState.directory
      return yield* Effect.acquireUseRelease(
        Effect.succeed(transport),
        (t) =>
          Effect.tryPromise({
            try: () => {
              const client = createClient(directory)
              return withTimeout(client.connect(t), timeout).then(() => client)
            },
            catch: (e) => (e instanceof Error ? e : new Error(String(e))),
          }),
        (t, exit) => (Exit.isFailure(exit) ? Effect.tryPromise(() => t.close()).pipe(Effect.ignore) : Effect.void),
      )
    })

    const DISABLED_RESULT: CreateResult = { status: { status: "disabled" } }

    const connectRemote = Effect.fn("MCP.connectRemote")(function* (
      key: string,
      mcp: ConfigMCPV1.Info & { type: "remote" },
    ) {
      const oauthDisabled = mcp.oauth === false
      const oauthConfig = typeof mcp.oauth === "object" ? mcp.oauth : undefined
      const url = remoteURL(mcp.url)
      if (!url) {
        return {
          client: undefined as MCPClient | undefined,
          status: { status: "failed" as const, error: `Invalid MCP URL for "${key}"` },
        }
      }
      let authProvider: McpOAuthProvider | undefined

      if (!oauthDisabled) {
        authProvider = new McpOAuthProvider(
          key,
          mcp.url,
          {
            clientId: oauthConfig?.clientId,
            clientSecret: oauthConfig?.clientSecret,
            scope: oauthConfig?.scope,
            callbackPort: oauthConfig?.callbackPort,
            redirectUri: oauthConfig?.redirectUri,
          },
          {
            onRedirect: async () => {},
          },
          auth,
        )
      }

      const transports: Array<{ name: string; transport: TransportWithAuth }> = [
        {
          name: "StreamableHTTP",
          transport: new StreamableHTTPClientTransport(url, {
            authProvider,
            requestInit: mcp.headers ? { headers: mcp.headers } : undefined,
          }),
        },
        {
          name: "SSE",
          transport: new SSEClientTransport(url, {
            authProvider,
            requestInit: mcp.headers ? { headers: mcp.headers } : undefined,
          }),
        },
      ]

      const connectTimeout = mcp.timeout ?? DEFAULT_TIMEOUT
      let lastStatus: Status | undefined

      for (const { name, transport } of transports) {
        const result = yield* connectTransport(transport, connectTimeout).pipe(
          Effect.map((client) => ({ client, transportName: name })),
          Effect.catch((error) => {
            const lastError = error instanceof Error ? error : new Error(String(error))
            const isAuthError =
              error instanceof UnauthorizedError || (authProvider && lastError.message.includes("OAuth"))

            if (isAuthError) {
              if (lastError.message.includes("registration") || lastError.message.includes("client_id")) {
                lastStatus = {
                  status: "needs_client_registration" as const,
                  error: "Server does not support dynamic client registration. Please provide clientId in config.",
                }
                return events
                  .publish(TuiEvent.ToastShow, {
                    title: "MCP Authentication Required",
                    message: `Server "${key}" requires a pre-registered client ID. Add clientId to your config.`,
                    variant: "warning",
                    duration: 8000,
                  })
                  .pipe(Effect.ignore, Effect.as(undefined))
              } else {
                pendingOAuthTransports.set(key, { transport })
                lastStatus = { status: "needs_auth" as const }
                return events
                  .publish(TuiEvent.ToastShow, {
                    title: "MCP Authentication Required",
                    message: `Server "${key}" requires authentication. Run: swarm mcp auth ${key}`,
                    variant: "warning",
                    duration: 8000,
                  })
                  .pipe(Effect.ignore, Effect.as(undefined))
              }
            }

            lastStatus = { status: "failed" as const, error: lastError.message }
            return Effect.void
          }),
        )
        if (result) return { client: result.client, status: { status: "connected" } as Status }
        // If this was an auth error, stop trying other transports
        if (lastStatus?.status === "needs_auth" || lastStatus?.status === "needs_client_registration") break
      }

      return {
        client: undefined as MCPClient | undefined,
        status: (lastStatus ?? { status: "failed", error: "Unknown error" }) as Status,
      }
    })

    /** Working directory and environment of a local MCP child (also used by the U20 graft build). */
    const localSpawn = Effect.fnUntraced(function* (mcp: ConfigMCPV1.Info & { type: "local" }) {
      const [cmd] = mcp.command
      const baseDir = yield* InstanceState.directory
      const cwd = mcp.cwd ? path.resolve(baseDir, mcp.cwd) : baseDir
      // Holding the password is a way to answer what autonomous mode holds, so a server's own config cannot ask for it.
      const env = withoutServerCredentials({
        ...process.env,
        // Register J03: the MCP self-spawn literal. A local MCP server configured to run Swarm
        // itself is recognised by the Swarm binary name only (Q3 creates no `opencode` alias),
        // and BUN_BE_BUN makes that child run as plain Bun rather than as the compiled CLI.
        ...(cmd === "swarm" ? { BUN_BE_BUN: "1" } : {}),
        ...mcp.environment,
      })
      return { cwd, env }
    })

    /**
     * U20: graft lists no tools without a graph, and a connection keeps its first list. For a project with no graph the
     * graph is built in the background after graft connected, then graft is connected again and ToolsChanged is
     * published (M12 CR-1: no server's tools wait on the build). A failed build is remembered per folder.
     */
    const buildGraftGraph = Effect.fnUntraced(function* (
      s: State,
      key: string,
      mcp: ConfigMCPV1.Info & { type: "local" },
      bridge: EffectBridge.Shape,
    ) {
      const { cwd, env } = yield* localSpawn(mcp)
      const plan = planGraftBuild({ name: key, command: mcp.command, cwd, env })
      if (!plan.run) {
        if (key === GRAFT_MCP_NAME) yield* Effect.logDebug("graft graph build skipped", { server: key, reason: plan.reason })
        return
      }
      const signal = s.builds.signal
      bridge.fork(
        Effect.gen(function* () {
          yield* Effect.logInfo("graft graph build starting", { server: key })
          const built = yield* Effect.promise(() => runGraftBuild(plan.argv, cwd, env, GRAFT_BUILD_TIMEOUT_MS, signal))
          if (signal.aborted) return
          if (!built.ok) {
            recordGraftBuildFailure(cwd)
            yield* Effect.logWarning("graft graph build failed; graft stays without a graph", {
              server: key,
              durationMs: built.ms,
              reason: logText(built.reason, LOG_TEXT_MAX_BYTES),
            })
            return
          }
          yield* Effect.logInfo("graft graph build done; reconnecting graft", { server: key, durationMs: built.ms })
          const result = yield* create(key, mcp)
          // A disconnect, disable or removal while the build ran wins over the reconnect.
          if (signal.aborted || s.status[key]?.status !== "connected") {
            if (result.mcpClient) yield* Effect.tryPromise(() => result.mcpClient!.close()).pipe(Effect.ignore)
            return
          }
          if (!result.mcpClient) {
            yield* Effect.logWarning("graft reconnect after the build failed", { server: key })
            return
          }
          yield* storeClient(s, key, result.mcpClient, result.defs!, result.instructions, mcp.timeout)
          yield* events.publish(ToolsChanged, { server: key }).pipe(Effect.ignore)
        }).pipe(Effect.ignore),
      )
    })

    const connectLocal = Effect.fn("MCP.connectLocal")(function* (
      key: string,
      mcp: ConfigMCPV1.Info & { type: "local" },
    ) {
      const [cmd, ...args] = mcp.command
      const { cwd, env } = yield* localSpawn(mcp)

      const transport = new StdioClientTransport({
        stderr: "pipe",
        command: cmd,
        args,
        cwd,
        env,
      })

      // F4 (1.3.2): read the child's stderr — `BRIDGE_START`, `HOST_UNREACHABLE`, `TOKEN_REJECTED` were reaching no log
      // at all (12c §C). Row 16b moved the attach here from `watch` on row 18 finding F-N1: the SDK creates the
      // PassThrough in the constructor and pipes the child into it at `start()` (`stdio.js:54,:98`), and the getter's own
      // doc says attaching before start "prevents loss of any early error output emitted by the child process"
      // (`client/stdio.d.ts:60-64`). A bridge that writes its reason and exits 3 during the handshake has no client for
      // `watch` to attach to, so that was exactly the byte window still being lost; draining from spawn also stops a
      // chatty dying child from filling the pipe and blocking until the connect timeout releases the transport.
      const stderr = transport.stderr
      if (stderr) {
        // A bridge of its own, because these are the earliest bytes of a child that may never become a client. Logging
        // through a plain callback cannot re-enter the Effect logger, and this is the file's existing pattern for that
        // (`bridge.fork` at the `onclose` and `serverLog` handlers below).
        const bridge = yield* EffectBridge.make()
        bridge.fork(stderrLog(key, stderr as unknown as AsyncIterable<Uint8Array>))
      }

      const connectTimeout = mcp.timeout ?? DEFAULT_TIMEOUT
      return yield* connectTransport(transport, connectTimeout).pipe(
        Effect.map((client): { client: MCPClient | undefined; status: Status } => ({
          client,
          status: { status: "connected" },
        })),
        Effect.catch((error): Effect.Effect<{ client: MCPClient | undefined; status: Status }> => {
          const msg = error instanceof Error ? error.message : String(error)
          return Effect.succeed({ client: undefined, status: { status: "failed", error: msg } })
        }),
      )
    })

    const create = Effect.fn("MCP.create")(
      function* (key: string, mcp: ConfigMCPV1.Info) {
        if (mcp.enabled === false) {
          return DISABLED_RESULT
        }

        // SEC-13 (1.2.6 row 56a): a name that could compose the built-in datum-studio tool keys never connects
        // (load, connect, OAuth completion all come through here).
        const refused = serverRefusal(key, mcp, "load")
        if (refused) {
          yield* Effect.logWarning("MCP server refused", { key })
          return { status: { status: "failed", error: refused } } satisfies CreateResult
        }

        const { client: mcpClient, status } =
          mcp.type === "remote"
            ? yield* connectRemote(key, mcp as ConfigMCPV1.Info & { type: "remote" })
            : yield* connectLocal(key, mcp as ConfigMCPV1.Info & { type: "local" })

        if (!mcpClient) {
          if (status.status !== "connected" && status.status !== "disabled") {
            // F2b (1.3.2): the reason was already sitting in status.error and this line threw it away, which is why a
            // launcher that exited 3 left no trace of why (06 §5). Message and three fields unchanged; the scrubbed
            // reason is added.
            yield* Effect.logWarning("server unavailable", {
              key,
              type: mcp.type,
              status: status.status,
              error: logText("error" in status ? status.error : "no error text", LOG_TEXT_MAX_BYTES),
            })
          }
          return { status } satisfies CreateResult
        }

        return yield* Effect.gen(function* () {
          const listed = mcpClient.getServerCapabilities()?.tools ? yield* McpCatalog.defs(mcpClient, mcp.timeout, key) : []
          if (!listed) {
            return yield* Effect.fail(new Error("Failed to get tools"))
          }
          return {
            mcpClient,
            status,
            defs: listed,
            instructions: mcpClient.getInstructions()?.trim(),
          } satisfies CreateResult
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.tryPromise(() => mcpClient.close()).pipe(Effect.ignore, Effect.andThen(Effect.failCause(cause))),
          ),
          // F2 (1.3.2): a thrown cause used to become a failed status with no line at all, which is the route that
          // turns a loud defs() failure (catalog.ts:51 swallows the list error to void, so this is "Failed to get
          // tools") into permanent silent absence. It is written down here as a tap, because this is where the server
          // key is in scope and the cause still flows on to the handler below, which returns exactly what it returned
          // before. Interrupts are not logged.
          Effect.tapCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.void
              : Effect.logWarning("MCP create failed", { key, error: logText(causeText(cause), LOG_TEXT_MAX_BYTES) }),
          ),
        )
      },
      Effect.map((result): CreateResult => result),
      // F-N2 (row 18): the coverage boundary of the F2 tap is recorded here on purpose. This handler cannot name the
      // server key — an `Effect.fn` pipe operator never sees the call arguments — and it cannot log keyless either,
      // because every tapped cause arrives here too, so logging would double the line for the common defs() failure.
      // What is left uncovered is therefore a defect escaping the connect helpers themselves: both catch their own
      // failures, and `connectTransport` releases the transport on failure, so only a synchronous throw from the SDK
      // transport constructor would flip status here without a line.
      // Closing that properly means moving the failure conversion inside the generator, which is a larger change than a
      // hotfix should carry; until then, a silent `failed` status with no matching WARN points here.
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt
        const error = Cause.squash(cause)
        return Effect.succeed<CreateResult>({
          status: { status: "failed", error: error instanceof Error ? error.message : String(error) },
        })
      }),
    )
    const cfgSvc = yield* Config.Service

    const descendants = Effect.fnUntraced(
      function* (pid: number) {
        if (process.platform === "win32") return [] as number[]
        const pids: number[] = []
        const queue = [pid]
        for (let index = 0; index < queue.length; index++) {
          const current = queue[index]
          const handle = yield* spawner.spawn(ChildProcess.make("pgrep", ["-P", String(current)], { stdin: "ignore" }))
          const text = yield* Stream.mkString(Stream.decodeText(handle.stdout))
          yield* handle.exitCode
          for (const tok of text.split("\n")) {
            const cpid = parseInt(tok, 10)
            if (!isNaN(cpid) && !pids.includes(cpid)) {
              pids.push(cpid)
              queue.push(cpid)
            }
          }
        }
        return pids
      },
      Effect.scoped,
      Effect.catch(() => Effect.succeed([] as number[])),
    )

    function watch(s: State, name: string, client: MCPClient, bridge: EffectBridge.Shape, timeout?: number) {
      client.onclose = () => {
        if (s.clients[name] !== client) return
        delete s.clients[name]
        delete s.defs[name]
        delete s.instructions[name]
        s.status[name] = { status: "failed", error: "Connection closed" }
        bridge.fork(
          Effect.logWarning("MCP connection closed", { server: name }).pipe(
            Effect.andThen(events.publish(ToolsChanged, { server: name })),
            Effect.ignore,
          ),
        )
        // M-02 (1.2.6 row 54c): only the built-in server, and only within its budget. Registered before the SDK
        // rejects the pending calls (Protocol._onclose calls onclose first), so those calls find it.
        if (name !== DATUM_STUDIO_MCP || s.reconnecting[name]) return
        if ((s.reconnects[name] ?? 0) >= BUILTIN_MCP_RECONNECT_ATTEMPTS) return
        s.reconnects[name] = (s.reconnects[name] ?? 0) + 1
        const pending = bridge
          .promise(reconnect(s, name).pipe(Effect.catchCause(() => Effect.succeed(undefined))))
          .catch(() => undefined)
          .finally(() => {
            if (s.reconnecting[name] === pending) delete s.reconnecting[name]
          })
        s.reconnecting[name] = pending
      }

      client.setNotificationHandler(LoggingMessageNotificationSchema, (notification) =>
        bridge.promise(serverLog(name, notification.params)),
      )

      if (!client.getServerCapabilities()?.tools) return
      client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
        if (s.clients[name] !== client || s.status[name]?.status !== "connected") return

        const listed = await bridge.promise(McpCatalog.defs(client, timeout, name))
        if (!listed) return
        if (s.clients[name] !== client || s.status[name]?.status !== "connected") return

        s.defs[name] = listed
        // Row 7: an empty list announced by the live server is its own statement, not lost tools.
        if (listed.length > 0) s.offered[name] = true
        else delete s.offered[name]
        await bridge.promise(events.publish(ToolsChanged, { server: name }).pipe(Effect.ignore))
      })
    }

    /** M-02: start the server again from its config; stores the new client unless something else took the slot. */
    const reconnect = Effect.fnUntraced(function* (s: State, name: string) {
      const cfg = yield* cfgSvc.get()
      const mcp = s.config[name] ?? cfg.mcp?.[name]
      if (!mcp || !isMcpConfigured(mcp) || mcp.enabled === false) return undefined
      yield* Effect.logWarning("MCP reconnect", { server: name })
      const result = yield* create(name, mcp)
      // A disconnect, connect or add while this ran owns the slot now.
      const untouched = s.clients[name] === undefined && s.status[name]?.status === "failed"
      if (!result.mcpClient || !untouched) {
        if (result.mcpClient) yield* Effect.tryPromise(() => result.mcpClient!.close()).pipe(Effect.ignore)
        else if (untouched) s.status[name] = result.status
        return s.clients[name]
      }
      yield* storeClient(s, name, result.mcpClient, result.defs!, result.instructions, mcp.timeout)
      yield* events.publish(ToolsChanged, { server: name }).pipe(Effect.ignore)
      return result.mcpClient
    })

    const retrying = new WeakMap<MCPClient, MCPClient>()

    /**
     * M-02: the built-in server's client as tools hold it. A call that was never sent because the bridge had closed
     * waits for the reconnect and runs once on the new client. A call already sent when the bridge closed returns its
     * "Connection closed" error and is not repeated (C19e): it may have run on the host, and studio_render or a mission
     * write must not run twice; the agent checks the state (e.g. studio_document_status) instead. Any other error, an
     * aborted call or no new client is the original failure. A call answered by the current client restores the
     * reconnect budget.
     */
    function retryOnce(s: State, name: string, client: MCPClient): MCPClient {
      const known = retrying.get(client)
      if (known) return known
      const answered = (by: MCPClient) => {
        if (s.clients[name] === by) delete s.reconnects[name]
      }
      const proxy = new Proxy(client, {
        get(target, prop) {
          const value = Reflect.get(target, prop, target)
          if (prop !== "callTool") return typeof value === "function" ? value.bind(target) : value
          return async (...args: Parameters<MCPClient["callTool"]>) => {
            try {
              const result = await target.callTool(...args)
              answered(target)
              return result
            } catch (error) {
              if (!neverSent(error)) throw error
              args[2]?.signal?.throwIfAborted()
              const next = await (s.reconnecting[name] ?? Promise.resolve(s.clients[name]))
              if (!next || next === target || s.status[name]?.status !== "connected") throw error
              const result = await next.callTool(...args)
              answered(next)
              return result
            }
          }
        },
      })
      retrying.set(client, proxy)
      return proxy
    }

    function serverLog(name: string, params: LoggingMessageNotification["params"]) {
      const fields = { server: name, logger: params.logger, level: params.level, data: params.data }
      switch (params.level) {
        case "debug":
          return Effect.logDebug("MCP server log", fields)
        case "info":
        case "notice":
          return Effect.logInfo("MCP server log", fields)
        case "warning":
          return Effect.logWarning("MCP server log", fields)
        case "error":
        case "critical":
        case "alert":
        case "emergency":
          return Effect.logError("MCP server log", fields)
      }
    }

    const state = yield* InstanceState.make<State>(
      Effect.fn("MCP.state")(function* () {
        const cfg = yield* cfgSvc.get()
        const bridge = yield* EffectBridge.make()
        const config = cfg.mcp ?? {}
        const s: State = {
          config: {},
          status: {},
          clients: {},
          defs: {},
          instructions: {},
          reconnects: {},
          reconnecting: {},
          offered: {},
          builds: new AbortController(),
        }

        yield* Effect.forEach(
          Object.entries(config),
          ([key, mcp]) =>
            Effect.gen(function* () {
              if (!isMcpConfigured(mcp)) {
                yield* Effect.logError("Ignoring MCP config entry without type", { key })
                return
              }

              if (mcp.enabled === false) {
                s.status[key] = { status: "disabled" }
                return
              }

              const result = yield* create(key, mcp)
              s.status[key] = result.status
              if (result.mcpClient) {
                s.clients[key] = result.mcpClient
                s.defs[key] = result.defs!
                if (result.defs!.length > 0) s.offered[key] = true
                if (result.instructions) s.instructions[key] = result.instructions
                watch(s, key, result.mcpClient, bridge, mcp.timeout)
              }
              if (mcp.type === "local") yield* buildGraftGraph(s, key, mcp, bridge)
            }),
          { concurrency: "unbounded" },
        )

        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            s.builds.abort()
            // F3 (1.3.2): the snapshot is what gets closed, so it is also what gets named. Clearing before closing is
            // what stops a re-entrant onclose from double-deleting (:532 guard), so the line is logged here rather
            // than in onclose, which cannot fire during shutdown.
            const clients = Object.entries(s.clients)
            s.clients = {}
            s.defs = {}
            s.instructions = {}
            yield* Effect.forEach(
              clients,
              ([name, client]) =>
                Effect.gen(function* () {
                  yield* Effect.logInfo("MCP connection closing", { server: name, reason: "instance disposed" })
                  const pid = client.transport instanceof StdioClientTransport ? client.transport.pid : null
                  if (typeof pid === "number") {
                    const pids = yield* descendants(pid)
                    for (const dpid of pids) {
                      try {
                        process.kill(dpid, "SIGTERM")
                      } catch {}
                    }
                  }
                  yield* Effect.tryPromise(() => client.close()).pipe(Effect.ignore)
                }),
              { concurrency: "unbounded" },
            )
            pendingOAuthTransports.clear()
          }),
        )

        return s
      }),
    )

    function closeClient(s: State, name: string) {
      const client = s.clients[name]
      delete s.clients[name]
      delete s.defs[name]
      delete s.instructions[name]
      if (!client) return Effect.void
      return Effect.tryPromise(() => client.close()).pipe(Effect.ignore)
    }

    const storeClient = Effect.fnUntraced(function* (
      s: State,
      name: string,
      client: MCPClient,
      listed: MCPToolDef[],
      instructions: string | undefined,
      timeout?: number,
    ) {
      const bridge = yield* EffectBridge.make()
      const previous = s.clients[name]
      s.status[name] = { status: "connected" }
      s.clients[name] = client
      s.defs[name] = listed
      if (listed.length > 0) s.offered[name] = true
      if (instructions) s.instructions[name] = instructions
      else delete s.instructions[name]
      watch(s, name, client, bridge, timeout)
      if (previous) yield* Effect.tryPromise(() => previous.close()).pipe(Effect.ignore)
      return s.status[name]
    })

    const status = Effect.fn("MCP.status")(function* () {
      const s = yield* InstanceState.get(state)

      const cfg = yield* cfgSvc.get()
      const config = cfg.mcp ?? {}
      const result: Record<string, Status> = {}

      for (const [key, mcp] of Object.entries(config)) {
        if (!isMcpConfigured(mcp)) continue
        result[key] = s.status[key] ?? { status: "disabled" }
      }

      for (const key of Object.keys(s.config)) {
        result[key] = s.status[key] ?? { status: "disabled" }
      }

      return result
    })

    const clients = Effect.fn("MCP.clients")(function* () {
      const s = yield* InstanceState.get(state)
      return s.clients
    })

    const instructions = Effect.fn("MCP.instructions")(function* () {
      const s = yield* InstanceState.get(state)
      return Object.entries(s.instructions)
        .filter(([name]) => s.status[name]?.status === "connected")
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, item]) => ({
          name,
          instructions: item,
          tools: (s.defs[name] ?? []).map((tool) => McpCatalog.toolName(name, tool.name)),
        }))
    })

    const createAndStore = Effect.fn("MCP.createAndStore")(function* (name: string, mcp: ConfigMCPV1.Info) {
      const s = yield* InstanceState.get(state)
      const result = yield* create(name, mcp)

      s.status[name] = result.status
      delete s.reconnects[name]
      if (!result.mcpClient) {
        yield* closeClient(s, name)
        delete s.clients[name]
        return result.status
      }

      const stored = yield* storeClient(s, name, result.mcpClient, result.defs!, result.instructions, mcp.timeout)
      if (mcp.type === "local") yield* buildGraftGraph(s, name, mcp, yield* EffectBridge.make())
      return stored
    })

    const add = Effect.fn("MCP.add")(function* (name: string, mcp: ConfigMCPV1.Info) {
      const s = yield* InstanceState.get(state)
      // SEC-13 (1.2.6 row 56a): refused before anything is stored, so a loaded server under the same name (the
      // built-in datum-studio) keeps its config, client and status; the refusal is reported in this response only.
      const refused = serverRefusal(name, mcp, "add")
      if (refused) {
        yield* Effect.logWarning("MCP server refused at add", { name })
        return { status: { ...s.status, [name]: { status: "failed", error: refused } satisfies Status } }
      }
      s.config[name] = mcp
      yield* createAndStore(name, mcp)
      return { status: s.status }
    })

    const connect = Effect.fn("MCP.connect")(function* (name: string) {
      const mcp = yield* requireMcpConfig(name)
      yield* createAndStore(name, { ...mcp, enabled: true })
    })

    const disconnect = Effect.fn("MCP.disconnect")(function* (name: string) {
      yield* requireMcpConfig(name)
      const s = yield* InstanceState.get(state)
      yield* closeClient(s, name)
      delete s.clients[name]
      // Row 7: the person turned it off, so its tools are no longer expected.
      delete s.offered[name]
      s.status[name] = { status: "disabled" }
    })

    function requestTimeout(s: State, name: string, configured: McpEntry | undefined, fallback?: number) {
      const staticTimeout = configured && isMcpConfigured(configured) ? configured.timeout : undefined
      return s.config[name]?.timeout ?? staticTimeout ?? fallback
    }

    const tools = Effect.fn("MCP.tools")(function* () {
      const result: Record<string, McpTool> = {}
      const s = yield* InstanceState.get(state)

      const cfg = yield* cfgSvc.get()
      const config = cfg.mcp ?? {}
      const global = (yield* cfgSvc.getGlobal()).mcp ?? {}
      const defaultTimeout = cfg.experimental?.mcp_timeout

      // Row 7 (1.3.3, MC-2 item 1): `onclose` drops a server's client and tool list at once and only then starts the
      // reconnect, so a list built in that window used to leave the server out without a word. Wait for the reconnect
      // first, each bounded by that server's connect timeout, so a bridge that never comes back cannot hold a step.
      const pending = Object.entries(s.reconnecting).flatMap(([name, promise]) => (promise ? [{ name, promise }] : []))
      if (pending.length > 0) {
        const started = Date.now()
        yield* Effect.forEach(
          pending,
          ({ name, promise }) => {
            const entry = s.config[name] ?? config[name]
            const wait = (entry && isMcpConfigured(entry) ? entry.timeout : undefined) ?? TOOLS_RECONNECT_WAIT_MS
            return Effect.promise(
              (signal) =>
                new Promise<void>((resolve) => {
                  const done = () => {
                    clearTimeout(timer)
                    resolve()
                  }
                  const timer = setTimeout(done, wait)
                  void promise.then(done, done)
                  signal.addEventListener("abort", done, { once: true })
                }),
            )
          },
          { concurrency: "unbounded", discard: true },
        )
        yield* Effect.logInfo("MCP tools waited for reconnect", {
          servers: pending.map((item) => item.name).join(","),
          waitedMs: Date.now() - started,
        })
      }

      // Row 7: a server that had tools and has none now fails the build by name. Not expected to have tools: a server
      // that never had any, one no longer configured, and one that is disabled (by config or by the person).
      for (const name of Object.keys(s.offered).sort()) {
        const entry = s.config[name] ?? config[name]
        if (!entry || !isMcpConfigured(entry)) continue
        const state = s.status[name]?.status
        if (state === undefined || state === "disabled") continue
        if (state === "connected" && s.clients[name] && (s.defs[name]?.length ?? 0) > 0) continue
        yield* Effect.logWarning("MCP tools unavailable", {
          server: name,
          status: state,
          reconnecting: s.reconnecting[name] !== undefined,
        })
        return yield* Effect.die(new ToolsUnavailableError({ server: name }))
      }

      for (const [clientName, client] of Object.entries(s.clients)) {
        if (s.status[clientName]?.status !== "connected") continue
        const mcpConfig = config[clientName]
        const listed = s.defs[clientName]
        if (!listed) {
          yield* Effect.logWarning("missing cached tools for connected server", { clientName })
          continue
        }
        // F0b (1.3.2): the guard above catches an absent list; a server that answers with no tools at all passed every
        // check here and still offered nothing, which is the genuinely silent shape (06 §8 item 4). The absence
        // warning's message is left alone so current log parsing does not move.
        //
        // F-N3 (row 18): gated on the advertised capability, because an empty list is the honest answer from a server
        // that never claimed `tools` (`:511` yields [] for exactly that case) and this loop runs on every prompt build.
        // Warning there would cry wolf once per turn about a server that is behaving correctly.
        if (listed.length === 0 && client.getServerCapabilities()?.tools) {
          yield* Effect.logWarning("connected server contributed no tools", { clientName })
        }
        const timeout = requestTimeout(s, clientName, mcpConfig, defaultTimeout)
        const source = sourceOf(clientName, s.config[clientName], mcpConfig, global[clientName])
        for (const def of listed) {
          // M-02 (1.2.6 row 54c): the built-in server's calls survive one bridge restart.
          const held = clientName === DATUM_STUDIO_MCP ? retryOnce(s, clientName, client) : client
          result[McpCatalog.toolName(clientName, def.name)] = { def, client: held, timeout, source }
        }
      }
      return result
    })

    function collectFromConnected<T extends { name: string }>(
      s: State,
      listFn: (c: Client, timeout?: number) => Promise<T[]>,
      label: string,
      key?: (item: T) => string,
      targetClientName?: string,
    ) {
      return Effect.gen(function* () {
        const cfg = yield* cfgSvc.get()
        return yield* Effect.forEach(
          Object.entries(s.clients).filter(
            ([name]) => s.status[name]?.status === "connected" && (!targetClientName || name === targetClientName),
          ),
          ([clientName, client]) =>
            McpCatalog.fetch(
              clientName,
              client,
              (c) => listFn(c, requestTimeout(s, clientName, cfg.mcp?.[clientName], cfg.experimental?.mcp_timeout)),
              label,
              key,
            ).pipe(Effect.map((items) => Object.entries(items ?? {}))),
          { concurrency: "unbounded" },
        ).pipe(Effect.map((results) => Object.fromEntries<T & { client: string }>(results.flat())))
      })
    }

    const prompts = Effect.fn("MCP.prompts")(function* () {
      return yield* collectFromConnected(yield* InstanceState.get(state), McpCatalog.prompts, "prompts")
    })

    const resources = Effect.fn("MCP.resources")(function* (clientName?: string) {
      return yield* collectFromConnected(
        yield* InstanceState.get(state),
        McpCatalog.resources,
        "resources",
        (resource) => resource.uri,
        clientName,
      )
    })

    const resourceTemplates = Effect.fn("MCP.resourceTemplates")(function* (clientName?: string) {
      return yield* collectFromConnected(
        yield* InstanceState.get(state),
        McpCatalog.resourceTemplates,
        "resource templates",
        (template) => template.uriTemplate,
        clientName,
      )
    })

    const withClient = Effect.fnUntraced(function* <A>(
      clientName: string,
      fn: (client: MCPClient, timeout?: number) => Promise<A>,
      label: string,
      meta?: Record<string, unknown>,
    ) {
      const s = yield* InstanceState.get(state)
      const client = s.clients[clientName]
      if (!client) {
        yield* Effect.logWarning(`client not found for ${label}`, { clientName })
        return undefined
      }
      const cfg = yield* cfgSvc.get()
      return yield* Effect.tryPromise({
        try: () => fn(client, requestTimeout(s, clientName, cfg.mcp?.[clientName], cfg.experimental?.mcp_timeout)),
        catch: (error) => error,
      }).pipe(
        Effect.tapError((error) =>
          Effect.logError(`failed to ${label}`, {
            clientName,
            ...meta,
            error: error instanceof Error ? error.message : String(error),
          }),
        ),
        Effect.orElseSucceed(() => undefined),
      )
    })

    const getPrompt = Effect.fn("MCP.getPrompt")(function* (
      clientName: string,
      name: string,
      args?: Record<string, string>,
    ) {
      return yield* withClient(
        clientName,
        (client, timeout) => client.getPrompt({ name, arguments: args }, { timeout }),
        "getPrompt",
        { promptName: name },
      )
    })

    const readResource = Effect.fn("MCP.readResource")(function* (clientName: string, resourceUri: string) {
      return yield* withClient(
        clientName,
        (client, timeout) => client.readResource({ uri: resourceUri }, { timeout }),
        "readResource",
        { resourceUri },
      )
    })

    const getMcpConfig = Effect.fnUntraced(function* (mcpName: string) {
      const s = yield* InstanceState.get(state)
      if (s.config[mcpName]) return s.config[mcpName]

      const cfg = yield* cfgSvc.get()
      const mcpConfig = cfg.mcp?.[mcpName]
      if (!mcpConfig || !isMcpConfigured(mcpConfig)) return undefined
      return mcpConfig
    })

    const requireMcpConfig = Effect.fnUntraced(function* (mcpName: string) {
      const mcpConfig = yield* getMcpConfig(mcpName)
      if (!mcpConfig) return yield* new NotFoundError({ name: mcpName })
      return mcpConfig
    })

    const startAuth = Effect.fn("MCP.startAuth")(function* (mcpName: string) {
      const mcpConfig = yield* requireMcpConfig(mcpName)
      const refused = serverRefusal(mcpName, mcpConfig, "load")
      if (refused) throw new Error(refused)
      if (mcpConfig.type !== "remote") throw new Error(`MCP server ${mcpName} is not a remote server`)
      if (mcpConfig.oauth === false) throw new Error(`MCP server ${mcpName} has OAuth explicitly disabled`)
      const url = remoteURL(mcpConfig.url)
      if (!url) throw new Error(`Invalid MCP URL for "${mcpName}"`)

      // OAuth config is optional - if not provided, we'll use auto-discovery
      const oauthConfig = typeof mcpConfig.oauth === "object" ? mcpConfig.oauth : undefined

      // Resolve effective redirect URI: explicit redirectUri > callbackPort shorthand > default
      const effectiveRedirectUri =
        oauthConfig?.redirectUri ??
        (oauthConfig?.callbackPort ? `http://127.0.0.1:${oauthConfig.callbackPort}${OAUTH_CALLBACK_PATH}` : undefined)

      // Start the callback server with custom redirectUri if configured
      yield* Effect.promise(() => McpOAuthCallback.ensureRunning(effectiveRedirectUri))

      const oauthState = Array.from(crypto.getRandomValues(new Uint8Array(32)))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
      yield* auth.updateOAuthState(mcpName, oauthState)
      let capturedUrl: URL | undefined
      const authProvider = new McpOAuthPendingProvider(
        mcpName,
        mcpConfig.url,
        {
          clientId: oauthConfig?.clientId,
          clientSecret: oauthConfig?.clientSecret,
          scope: oauthConfig?.scope,
          redirectUri: effectiveRedirectUri,
        },
        {
          onRedirect: async (url) => {
            capturedUrl = url
          },
        },
        auth,
      )

      const transport = new StreamableHTTPClientTransport(url, {
        authProvider,
        requestInit: mcpConfig.headers ? { headers: mcpConfig.headers } : undefined,
      })
      const directory = yield* InstanceState.directory

      return yield* Effect.tryPromise({
        try: () => {
          const client = createClient(directory)
          return client.connect(transport).then(async () => {
            await authProvider.commit()
            return { authorizationUrl: "", oauthState, client } satisfies AuthResult
          })
        },
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) => {
          if (error instanceof UnauthorizedError && capturedUrl) {
            pendingOAuthTransports.set(mcpName, { transport, provider: authProvider })
            return Effect.succeed({ authorizationUrl: capturedUrl.toString(), oauthState } satisfies AuthResult)
          }
          return Effect.die(error)
        }),
      )
    })

    const authenticate = Effect.fn("MCP.authenticate")(function* (
      mcpName: string,
      onAuthorization?: (authorizationUrl: string) => void,
    ) {
      const result = yield* startAuth(mcpName)
      if (!result.authorizationUrl) {
        const client = "client" in result ? result.client : undefined
        const mcpConfig = yield* requireMcpConfig(mcpName).pipe(
          Effect.tapError(() => Effect.tryPromise(() => client?.close() ?? Promise.resolve()).pipe(Effect.ignore)),
        )

        const listed = client
          ? client.getServerCapabilities()?.tools
            ? yield* McpCatalog.defs(client, mcpConfig.timeout, mcpName)
            : []
          : undefined
        if (!client || !listed) {
          yield* Effect.tryPromise(() => client?.close() ?? Promise.resolve()).pipe(Effect.ignore)
          return { status: "failed", error: "Failed to get tools" } satisfies Status
        }

        const s = yield* InstanceState.get(state)
        yield* auth.clearOAuthState(mcpName)
        return yield* storeClient(s, mcpName, client, listed, client.getInstructions()?.trim(), mcpConfig.timeout)
      }

      const callbackPromise = McpOAuthCallback.waitForCallback(result.oauthState, mcpName)
      onAuthorization?.(result.authorizationUrl)

      yield* browser.open(result.authorizationUrl).pipe(
        Effect.catch(() => {
          return events.publish(BrowserOpenFailed, { mcpName, url: result.authorizationUrl }).pipe(Effect.ignore)
        }),
      )

      const code = yield* Effect.promise(() => callbackPromise)

      const storedState = yield* auth.getOAuthState(mcpName)
      if (storedState !== result.oauthState) {
        yield* auth.clearOAuthState(mcpName)
        throw new Error("OAuth state mismatch - potential CSRF attack")
      }
      yield* auth.clearOAuthState(mcpName)
      return yield* finishAuth(mcpName, code)
    })

    const finishAuth = Effect.fn("MCP.finishAuth")(function* (mcpName: string, authorizationCode: string) {
      yield* requireMcpConfig(mcpName)
      const pending = pendingOAuthTransports.get(mcpName)
      if (!pending) throw new Error(`No pending OAuth flow for MCP server: ${mcpName}`)

      const error = yield* Effect.tryPromise({
        try: () => pending.transport.finishAuth(authorizationCode),
        catch: (error) => error,
      }).pipe(
        Effect.match({
          onFailure: (error) => (error instanceof Error ? error.message : String(error)),
          onSuccess: () => undefined,
        }),
      )

      if (error) return { status: "failed", error: `OAuth completion failed: ${error}` } satisfies Status

      yield* Effect.promise(() => pending.provider?.commit() ?? Promise.resolve())
      yield* auth.clearCodeVerifier(mcpName)
      pendingOAuthTransports.delete(mcpName)

      const mcpConfig = yield* requireMcpConfig(mcpName)

      return yield* createAndStore(mcpName, { ...mcpConfig, enabled: true })
    })

    const removeAuth = Effect.fn("MCP.removeAuth")(function* (mcpName: string) {
      yield* auth.remove(mcpName)
      McpOAuthCallback.cancelPending(mcpName)
      pendingOAuthTransports.delete(mcpName)
    })

    const supportsOAuth = Effect.fn("MCP.supportsOAuth")(function* (mcpName: string) {
      const mcpConfig = yield* requireMcpConfig(mcpName)
      return mcpConfig.type === "remote" && mcpConfig.oauth !== false
    })

    const hasStoredTokens = Effect.fn("MCP.hasStoredTokens")(function* (mcpName: string) {
      const entry = yield* auth.get(mcpName)
      return !!entry?.tokens
    })

    const getAuthStatus = Effect.fn("MCP.getAuthStatus")(function* (mcpName: string) {
      const runtimeConfig = (yield* InstanceState.has(state))
        ? (yield* InstanceState.get(state)).config[mcpName]
        : undefined
      const mcpConfig = runtimeConfig ?? (yield* cfgSvc.get()).mcp?.[mcpName]
      if (!mcpConfig || !isMcpConfigured(mcpConfig) || mcpConfig.type !== "remote") return "not_authenticated"
      const entry = yield* auth.getForUrl(mcpName, mcpConfig.url)
      if (!entry?.tokens) return "not_authenticated"
      if (entry.tokens.expiresAt && entry.tokens.expiresAt < Date.now() / 1000) return "expired"
      return "authenticated"
    })

    return Service.of({
      status,
      clients,
      instructions,
      tools,
      prompts,
      resources,
      resourceTemplates,
      add,
      connect,
      disconnect,
      getPrompt,
      readResource,
      startAuth,
      authenticate,
      finishAuth,
      removeAuth,
      supportsOAuth,
      hasStoredTokens,
      getAuthStatus,
    })
  }),
)

export type AuthStatus = "authenticated" | "expired" | "not_authenticated"

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [CrossSpawnSpawner.node, McpAuth.node, EventV2Bridge.node, Config.node, McpBrowser.node],
})

export * as MCP from "."
