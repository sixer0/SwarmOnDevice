// Spike S5 (1.3.5 row S5a): dry run of the probe page in headless Chromium, no Office.
//
//   SPIKE_HTTP=1 SPIKE_PORT=<free port> bun server.ts <dir>     (other shell)
//   PLAYWRIGHT_CORE=<path to playwright-core> [PW_EXECUTABLE=<chromium>] bun dry-run.mjs http://127.0.0.1:<port>/s5/index.html
//
// Never points at the running Swarm (port 46317). The Office.js CDN request is answered
// locally by Playwright routing, so nothing leaves the machine:
//   absent   CDN request aborted: Office.js absent           -> every probe "unavailable"
//   nohost   stub: Office.onReady resolves { host: null }     -> every probe "unavailable"
//   wordfail stub: host Word, every Word.run rejects          -> Word probes "error",
//            Excel probes "unavailable" (other host), owner steps shown
// Prints one JSON summary per scenario; exit 1 when a scenario misses its expectation.
const pwPath = process.env.PLAYWRIGHT_CORE
const url = process.argv[2]
if (!pwPath || !url) {
  console.error("usage: PLAYWRIGHT_CORE=<dir> bun dry-run.mjs <page url>")
  process.exit(2)
}
if (url.includes(":46317")) {
  console.error("refusing the production bridge port 46317")
  process.exit(2)
}
const { chromium } = await import(pwPath)
const CDN = "https://officeapis.public.onecdn.static.microsoft/**"

const stub = (host) => `
window.OfficeExtension = { Error: class extends Error {} };
window.Office = {
  onReady: () => Promise.resolve({ host: ${JSON.stringify(host)}, platform: ${host ? '"Mac"' : "null"} }),
  context: {
    requirements: { isSetSupported: () => false },
    diagnostics: { version: "dry-run" },
    displayLanguage: "en-US",
  },
};
window.Word = { run: () => Promise.reject(new Error("dry-run: Word.run stub rejects")) };
`

const scenarios = [
  { name: "absent", route: (r) => r.abort(), expect: (s) => all(s, "unavailable") },
  { name: "nohost", route: (r) => r.fulfill({ contentType: "text/javascript", body: stub(null) }), expect: (s) => all(s, "unavailable") },
  {
    name: "wordfail",
    route: (r) => r.fulfill({ contentType: "text/javascript", body: stub("Word") }),
    click: "#word-run",
    expect: (s) =>
      Object.entries(s.results).every(([id, r]) =>
        /^(AC-S5-(7|8|9|10|11x)|X-X-)/.test(id) ? r.status === "unavailable" : ["error", "ok", "waiting-owner"].includes(r.status),
      ),
  },
]
const all = (s, status) => Object.keys(s.results).length === 15 && Object.values(s.results).every((r) => r.status === status)

// PW_EXECUTABLE: an installed Chromium when the bundled revision is not downloaded.
const browser = await chromium.launch({ headless: true, executablePath: process.env.PW_EXECUTABLE || undefined })
let failed = false
for (const sc of scenarios) {
  const page = await browser.newPage()
  const consoleLines = []
  page.on("console", (m) => consoleLines.push(`${m.type()}: ${m.text()}`))
  await page.route(CDN, sc.route)
  await page.goto(url, { waitUntil: "load" })
  await page.waitForFunction(() => document.querySelector("#json")?.value.includes('"results"'), null, { timeout: 15000 })
  if (sc.click) {
    await page.waitForSelector(`${sc.click}:not([disabled])`, { state: "visible" })
    await page.click(sc.click)
    await page.waitForSelector("#word-undo-step:not([hidden])", { timeout: 15000 })
  }
  await page.waitForTimeout(300)
  const state = JSON.parse(await page.$eval("#json", (e) => e.value))
  const ok = sc.expect(state)
  failed ||= !ok
  const statuses = Object.fromEntries(Object.entries(state.results).map(([id, r]) => [id, r.status === "error" ? `error: ${r.error?.message}` : `${r.status}${r.reason ? `: ${r.reason}` : ""}`]))
  console.log(
    JSON.stringify(
      {
        scenario: sc.name,
        pass: ok,
        status: await page.$eval("#status", (e) => e.textContent),
        probes: Object.keys(state.results).length,
        statuses,
        ownerStepsShown: await page.$eval("#word-undo-step", (e) => !e.hidden),
        cspViolations: consoleLines.filter((l) => /Content Security Policy/i.test(l)),
      },
      null,
      1,
    ),
  )
  await page.close()
}
await browser.close()
process.exit(failed ? 1 : 0)
