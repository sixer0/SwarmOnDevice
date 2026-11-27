// 1.3.8 row 115b (H138-19 branch B1, RC-14): no_persistent_cookie_consumer.
// Row 115a turns the cookie-encryption fuse off on macOS. That is safe only while Swarm keeps nothing worth
// protecting in the Chromium cookie store, and while Swarm never deletes the existing `Cookies` file (Electron says
// an old encrypted store becomes unreadable after the switch; deleting it would still be a user-data deletion).
// This source test fails when either changes. Any future in-app login, external page or new cookie writer must
// reopen the RC-14 security review before an allowlist entry here is added.
import { describe, expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const DESKTOP = join(import.meta.dir, "..", "..")
const APP = join(DESKTOP, "..", "app")

type Source = { file: string; code: string }

function walk(root: string, exts: readonly string[]): string[] {
  if (!existsSync(root)) return []
  const out: string[] = []
  for (const name of readdirSync(root)) {
    if (name === "node_modules" || name.startsWith(".")) continue
    if (name.endsWith(".d.ts")) continue // type declarations only (app/src/custom-elements.d.ts is a symlink)
    const path = join(root, name)
    if (statSync(path).isDirectory()) out.push(...walk(path, exts))
    else if (exts.some((ext) => name.endsWith(ext))) out.push(path)
  }
  return out
}

// Drops block comments and `//` line comments (only when `//` starts the line or follows whitespace, so
// `oc://renderer` and `https://` inside code stay). Comments may talk about cookies; code may not.
function stripComments(text: string) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => line.replace(/(^|\s)\/\/.*$/, "$1"))
    .join("\n")
}

function runtimeSources(root: string, base: string, exts: readonly string[]): Source[] {
  return walk(root, exts)
    .filter((path) => !/\.test\.tsx?$/.test(path) && !/\.fixture\.tsx?$/.test(path))
    .map((path) => ({ file: relative(base, path), code: stripComments(readFileSync(path, "utf8")) }))
}

const TS = [".ts", ".tsx"] as const
const desktopRuntime = () => [
  ...runtimeSources(join(DESKTOP, "src", "main"), DESKTOP, TS),
  ...runtimeSources(join(DESKTOP, "src", "preload"), DESKTOP, TS),
  ...runtimeSources(join(DESKTOP, "src", "renderer"), DESKTOP, TS),
]
// The app UI (packages/app) runs inside the desktop renderer in the default session.
const appRuntime = () => runtimeSources(join(APP, "src"), APP, TS)

function hits(sources: Source[], pattern: RegExp) {
  const found: string[] = []
  for (const { file, code } of sources) {
    code.split("\n").forEach((line, index) => {
      if (pattern.test(line)) found.push(`${file}:${index + 1}: ${line.trim()}`)
    })
  }
  return found
}

describe("RC-14 no_persistent_cookie_consumer", () => {
  test("the scan sees the real sources (guards against an empty walk)", () => {
    const desktop = desktopRuntime().map((source) => source.file)
    expect(desktop).toContain(join("src", "main", "windows.ts"))
    expect(desktop).toContain(join("src", "main", "datum-render", "electron-renderer.ts"))
    expect(desktop.length).toBeGreaterThan(50)
    expect(appRuntime().length).toBeGreaterThan(50)
  })

  test("no Electron cookie API: no `.cookies` in desktop or app runtime code", () => {
    expect(hits([...desktopRuntime(), ...appRuntime()], /\.cookies\b/)).toEqual([])
  })

  test("no persistent session partition: no `persist:` partition name anywhere", () => {
    expect(hits([...desktopRuntime(), ...appRuntime()], /["'`]persist:/)).toEqual([])
  })

  test("no <webview> tag: `webviewTag: true` never appears", () => {
    expect(hits(desktopRuntime(), /webviewTag\s*:\s*true/)).toEqual([])
  })

  test("every loadURL is one of the three reviewed internal targets (no external page in any session)", () => {
    const calls = hits(desktopRuntime(), /\bloadURL\s*\(/).map((hit) => hit.replace(/^(.*?):\d+: /, "$1: "))
    expect(calls.sort()).toEqual(
      [
        // Dev-only Vite server, set by electron-vite; packaged builds never have ELECTRON_RENDERER_URL.
        `${join("src", "main", "windows.ts")}: void win.loadURL(url.toString())`,
        // Packaged renderer on the app's own oc://renderer scheme.
        `${join("src", "main", "windows.ts")}: void win.loadURL(\`\${rendererProtocol}://\${rendererHost}/\${html}\`)`,
        // In-memory "datum-render" partition, blank page then setContent.
        `${join("src", "main", "datum-render", "electron-renderer.ts")}: await win.loadURL("about:blank")`,
      ].sort(),
    )
    const windows = readFileSync(join(DESKTOP, "src", "main", "windows.ts"), "utf8")
    expect(windows).toContain(`const rendererProtocol = "oc"`)
    expect(windows).toMatch(/const devUrl = process\.env\.ELECTRON_RENDERER_URL\s*\n\s*if \(devUrl\) \{\s*\n\s*const url = new URL\(html, devUrl\)/)
    // The render partition stays in memory (no `persist:` prefix; checked above) with the cache off.
    const pages = readFileSync(join(DESKTOP, "src", "main", "datum-render", "pages.ts"), "utf8")
    expect(pages).toContain(`export const RENDER_PARTITION = "datum-render"`)
  })

  test("page-script cookies: the only writer is the known oc_locale preference cookie (non-secret)", () => {
    // 115b finding: packages/app writes `oc_locale` (Max-Age one year) from oc://renderer, a standard scheme, so
    // Chromium keeps it in the default-session Cookies store. It holds a locale code only; the desktop never reads it
    // (it is used by packages/web). Any other writer, or a change to this one, must go back to RC-14 review.
    const writers = hits([...desktopRuntime(), ...appRuntime()], /document\.cookie\b|\bcookieStore\b/).map((hit) =>
      hit.replace(/^(.*?):\d+: /, "$1: "),
    )
    expect(writers).toEqual([`${join("src", "context", "language.tsx")}: document.cookie = cookie(value)`])
    const language = readFileSync(join(APP, "src", "context", "language.tsx"), "utf8")
    expect(language).toContain("return `oc_locale=${encodeURIComponent(locale)}; Path=/; Max-Age=31536000; SameSite=Lax`")
    expect(language.match(/document\.cookie/g)?.length).toBe(1)
  })

  test("the Cookies file is never deleted or cleared by Swarm code, build scripts or the installer", () => {
    const scripts = runtimeSources(join(DESKTOP, "scripts"), DESKTOP, TS)
    const installer = walk(join(DESKTOP, "nsis"), [".nsh", ".ps1"]).map((path) => ({
      file: relative(DESKTOP, path),
      code: readFileSync(path, "utf8"),
    }))
    const all = [...desktopRuntime(), ...scripts, ...installer]
    // Any code mention of a cookie store is a review trigger. The one reviewed mention is the protected-home list
    // in path-policy.ts, which refuses ~/Library/Cookies as an agent path (it protects, never deletes).
    const mentions = hits(all, /cookie/i).filter(
      (hit) => !hit.startsWith(`${join("src", "main", "path-policy.ts")}:`) || !hit.includes(`"Library/Cookies", ".swarm/setup",`),
    )
    expect(mentions).toEqual([])
    // Session-wide wipes would empty the Cookies store without naming it.
    expect(hits(all, /\.clearStorageData\s*\(|\.clearData\s*\(|\.clearAuthCache\s*\(/)).toEqual([])
    // A recursive delete of the whole userData folder (which holds Cookies) is refused too.
    expect(hits(all, /\b(rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync)\s*\(\s*(electron\.)?app\.getPath\(\s*["']userData["']\s*\)\s*[,)]/)).toEqual([])
  })
})
