// Spike S5 (1.3.5 row S5a): throwaway server for the S5 probe page (spec §1, AC-S5-1..11).
//
// Pattern of ../s1-s2/server.ts, reduced to what S5 needs:
//   HTTPS (default): https://127.0.0.1:<port> and https://[::1]:<port> with the localhost
//     leaf from gen-certs.ts. Both listeners are required: 2026-11-16 SP-S1 showed every
//     Office request arriving over ::1 (F-S1-1).
//   HTTP (SPIKE_HTTP=1): http://127.0.0.1:<port> only, no certificate. For the dry run in a
//     plain browser; Office never loads it.
// Port: SPIKE_PORT, default 46335. Never 46317 (the production bridge of the installed Swarm,
// OFFICE_BRIDGE_PORT in src/constants.ts): the server refuses that port.
//
// Routes (all no-store; /s5/* carries the register §4.1 RC-6 pane CSP, as /s3/* did):
//   GET  /s5/ | /s5/index.html     probe page
//   GET  /s5/probe.js               probe module
//   GET  /s5/icons/icon-32.png|64   icons from <outDir>/icons (manifest icon URLs)
//   POST /s5/log                    probe result JSON, appended whole to <outDir>/access.log
//                                   as {"event":"probe-report","report":"<json>"} (max 256 KiB)
//
// Usage: bun server.ts [outDir]   (outDir = the gen-certs.ts output directory; in HTTP mode
//        any writable directory, created if missing). Stop with Ctrl-C.
import { appendFile, mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const out = process.argv[2] ?? join(process.env.TMPDIR ?? tmpdir(), "swarm-office-spike-s5")
const port = Number(process.env.SPIKE_PORT ?? 46335)
const plainHttp = process.env.SPIKE_HTTP === "1"
const PRODUCTION_PORT = 46317
if (port === PRODUCTION_PORT) {
  console.error(`refusing port ${PRODUCTION_PORT}: it belongs to the installed Swarm bridge`)
  process.exit(2)
}
const logFile = join(out, "access.log")
const MAX_REPORT = 256 * 1024
const here = import.meta.dir
const NO_STORE = { "Cache-Control": "no-store" }
const RC6_CSP =
  "default-src 'self'; script-src 'self' https://officeapis.public.onecdn.static.microsoft; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'"
const S5_HEADERS = { ...NO_STORE, "Content-Security-Policy": RC6_CSP }

await mkdir(out, { recursive: true })

const tls = plainHttp
  ? undefined
  : {
      cert: await Bun.file(join(out, "localhost.cert.pem")).text(),
      key: await Bun.file(join(out, "localhost.key.pem")).text(),
    }

async function log(entry: Record<string, unknown>) {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry })
  console.log(line)
  await appendFile(logFile, line + "\n")
}

function handler(listener: string) {
  return async (req: Request, server: { requestIP(req: Request): { address: string; family: string } | null }) => {
    const url = new URL(req.url)
    const peer = server.requestIP(req)
    await log({
      listener,
      method: req.method,
      path: url.pathname,
      peer: peer?.address,
      family: peer?.family,
      ua: req.headers.get("user-agent"),
    })
    if (req.method === "POST" && url.pathname === "/s5/log") {
      const body = await req.text()
      const bytes = Buffer.byteLength(body)
      if (bytes > MAX_REPORT) {
        await log({ listener, event: "probe-report-too-large", bytes })
        return new Response(null, { status: 413, headers: NO_STORE })
      }
      await log({ listener, event: "probe-report", bytes, report: body })
      return new Response(null, { status: 204, headers: NO_STORE })
    }
    if (req.method !== "GET") return new Response("method not allowed\n", { status: 405, headers: NO_STORE })
    if (url.pathname === "/s5/" || url.pathname === "/s5/index.html")
      return new Response(Bun.file(join(here, "index.html")), {
        headers: { ...S5_HEADERS, "Content-Type": "text/html; charset=utf-8" },
      })
    if (url.pathname === "/s5/probe.js")
      return new Response(Bun.file(join(here, "probe.js")), {
        headers: { ...S5_HEADERS, "Content-Type": "text/javascript; charset=utf-8" },
      })
    if (url.pathname === "/s5/icons/icon-32.png" || url.pathname === "/s5/icons/icon-64.png") {
      const file = Bun.file(join(out, "icons", url.pathname.slice("/s5/icons/".length)))
      if (await file.exists()) return new Response(file, { headers: { ...NO_STORE, "Content-Type": "image/png" } })
    }
    return new Response("not found\n", { status: 404, headers: NO_STORE })
  }
}

const servers = plainHttp
  ? [Bun.serve({ hostname: "127.0.0.1", port, fetch: handler(`http 127.0.0.1:${port}`) })]
  : [
      Bun.serve({ hostname: "127.0.0.1", port, tls, fetch: handler(`127.0.0.1:${port}`) }),
      Bun.serve({ hostname: "::1", port, tls, fetch: handler(`[::1]:${port}`) }),
    ]

await log({ event: "listening", listeners: servers.map((s) => s.url.href), out, mode: plainHttp ? "http" : "https" })

function stop() {
  for (const s of servers) s.stop(true)
  void log({ event: "stopped" }).then(() => process.exit(0))
}
process.on("SIGINT", stop)
process.on("SIGTERM", stop)
