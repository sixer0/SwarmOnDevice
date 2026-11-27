import { describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

// 1.3.5 W-UPG: the Windows installer replaces an earlier Swarm (1.3.1 / 1.3.4) in place. The NSIS code itself can only
// run on Windows; these tests pin what can be checked here: the identity the upgrade keys on, which hooks
// nsis/installer.nsh defines, and that processes are matched by full path inside the install folder, never by name.

const desktopDir = path.resolve(import.meta.dir, "..")
const nsh = readFileSync(path.join(desktopDir, "nsis", "installer.nsh"), "utf8")
const ps1Path = path.join(desktopDir, "nsis", "swarm-stop-processes.ps1")
const ps1 = readFileSync(ps1Path, "utf8")
// Comments are not code: strip `;` comment lines before looking for commands.
const nshCode = nsh
  .split("\n")
  .filter((line) => !line.trimStart().startsWith(";"))
  .join("\n")

function macro(name: string) {
  const match = nshCode.match(new RegExp(`!macro ${name}\\b[\\s\\S]*?!macroend`))
  expect(match).not.toBeNull()
  return match![0]
}

function resolvedConfig(env: Record<string, string>) {
  // The config reads its env at import, so it is resolved in a child process, never in this shared test process.
  const out = Bun.spawnSync({
    cmd: [
      process.execPath,
      "-e",
      'const c=(await import("./electron-builder.config.ts")).default; console.log(JSON.stringify({appId:c.appId,productName:c.productName,nsis:c.nsis,extraResources:c.extraResources}))',
    ],
    cwd: desktopDir,
    env: { ...process.env, ...env },
  })
  expect(out.exitCode).toBe(0)
  return JSON.parse(out.stdout.toString().trim().split("\n").pop()!)
}

describe("upgrade identity (win32-x64, prod)", () => {
  const config = resolvedConfig({ OPENCODE_CHANNEL: "prod", SWARM_BUILD_TARGET: "win32-x64" })

  test("same appId and productName as 1.3.1 / 1.3.4, so the NSIS GUID and registry keys match", () => {
    // APP_GUID = UUID v5 of appId unless nsis.guid is set (app-builder-lib NsisTarget.js:157).
    expect(config.appId).toBe("id.co.gsp.swarm.desktop")
    expect(config.productName).toBe("Swarm")
    expect(config.nsis.guid).toBeUndefined()
  })

  test("per-user one-click installer that keeps app data and runs installer.nsh", () => {
    expect(config.nsis.oneClick).toBe(true)
    expect(config.nsis.perMachine).toBe(false)
    expect(config.nsis.deleteAppDataOnUninstall).toBeUndefined()
    expect(config.nsis.include).toBe("nsis/installer.nsh")
  })

  test("the long-path folder the installer clears is the packaged knowledge-library", () => {
    const targets = (config.extraResources as Array<{ to?: string }>).map((entry) => entry.to)
    expect(targets).toContain("knowledge-library")
    expect(nshCode).toContain("$INSTDIR\\resources\\knowledge-library")
  })
})

describe("installer.nsh hooks", () => {
  test("keeps the one-time per-user folder seed in preInit", () => {
    const pre = macro("preInit")
    expect(pre).toContain('ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation')
    expect(pre).toContain('${If} $0 == ""')
  })

  test("defines the three electron-builder hooks used for the upgrade", () => {
    for (const name of ["customCheckAppRunning", "customUnInstallCheck", "customUnInstall"]) macro(name)
  })

  test("customCheckAppRunning stops by path, falls back to a name check without killing, then clears long paths", () => {
    const body = macro("customCheckAppRunning")
    expect(body).toContain("swarmRunStopScript check $0")
    expect(body).toContain("swarmRunStopScript stop $0")
    expect(body).toContain("swarmFindByName $0")
    expect(body).toMatch(/!ifndef BUILD_UNINSTALLER\s+!insertmacro swarmClearLongPaths/)
  })

  test("never kills a process by image name", () => {
    expect(nshCode).not.toMatch(/taskkill/i)
    expect(nshCode).not.toMatch(/Stop-Process\s/i)
    expect(macro("swarmFindByName")).toContain("tasklist")
  })

  test("the stop script is embedded from the project and gets its input through the environment", () => {
    const body = macro("swarmRunStopScript")
    expect(body).toContain('"${PROJECT_DIR}/nsis/${SWARM_STOP_PS1}"')
    expect(nsh).toContain('!define SWARM_STOP_PS1 "swarm-stop-processes.ps1"')
    expect(existsSync(ps1Path)).toBe(true)
    expect(body).toContain('SetEnvironmentVariable(t "SWARM_NSIS_INSTDIR", t "$INSTDIR")')
    expect(body).toContain("GetCurrentProcessId")
    expect(body).toContain("-ExecutionPolicy Bypass -File")
  })

  test("long-path removal uses the \\\\?\\ prefix for drive paths", () => {
    const body = macro("swarmRemoveTree")
    expect(body).toContain('StrCpy $1 "\\\\?\\${TARGET}"')
    expect(body).toContain("rd /S /Q")
  })

  test("a failed old uninstaller leads to an in-place replace, guarded to a folder holding Swarm", () => {
    const body = macro("customUnInstallCheck")
    // Stock order: a launch error is checked first and only logged (installUtil.nsh:124-126).
    expect(body.indexOf("${Errors}")).toBeLessThan(body.indexOf("$R0 != 0"))
    expect(body).toContain("swarmRunStopScript stop $1")
    expect(body).toMatch(/FileExists} "\$INSTDIR\\\$\{APP_EXECUTABLE_FILENAME\}"\s+\$\{OrIf\} \$\{FileExists\} "\$INSTDIR\\resources\\app\.asar"\s+!insertmacro swarmRemoveTree "\$INSTDIR"/)
  })

  test("customUnInstall clears the long-path folder in this version's uninstaller too", () => {
    expect(macro("customUnInstall")).toContain("swarmClearLongPaths")
  })

  test("messages are bilingual (Indonesian, then English)", () => {
    for (const name of ["SWARM_MSG_RUNNING", "SWARM_MSG_NOT_CLOSED", "SWARM_MSG_OLD_UNINSTALL_FAILED", "SWARM_MSG_FILES_LOCKED"]) {
      const line = nsh.split("\n").find((l) => l.startsWith(`!define ${name} `))
      expect(line).toBeDefined()
      expect(line).toMatch(/Swarm/)
      expect(line).toMatch(/\$\\n\$\\n/)
    }
  })
})

describe("swarm-stop-processes.ps1", () => {
  test("matches by full executable path under the install folder with a trailing backslash", () => {
    expect(ps1).toContain("$prefix = $dir.TrimEnd('\\') + '\\'")
    expect(ps1).toContain("$_.ExecutablePath.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)")
    expect(ps1).toContain("Get-CimInstance -ClassName Win32_Process")
  })

  test("never stops the caller or itself, and stops only by pid", () => {
    expect(ps1).toContain("$_.ProcessId -ne $self")
    expect(ps1).toContain("$_.ProcessId -ne $PID")
    expect(ps1).not.toMatch(/Stop-Process\s+-Name/i)
    expect(ps1).not.toMatch(/taskkill/i)
    expect(ps1).toMatch(/Stop-Process -Id \(\[int\]\$item\.ProcessId\) -Force/)
  })

  test("closes windows first, then forces, and re-reads the list before each forced round", () => {
    expect(ps1.indexOf("CloseMainWindow")).toBeLessThan(ps1.indexOf("Stop-Process"))
    expect(ps1).toMatch(/foreach \(\$item in Get-SwarmProcess\) \{\s+Stop-Process/)
  })

  test("refuses to run without an install folder and reports 0 / 1 / 2", () => {
    expect(ps1).toContain("if ([string]::IsNullOrWhiteSpace($dir)) { exit 2 }")
    expect(ps1).toContain("exit 1")
    expect(ps1).toContain("exit 0")
    expect(ps1).toMatch(/catch \{\s+exit 2\s+\}/)
  })
})

test("both files are plain ASCII (PowerShell 5.1 reads a BOM-less script in the ANSI code page)", () => {
  for (const text of [nsh, ps1]) expect(/[^\x09\x0a\x0d\x20-\x7e]/.test(text)).toBe(false)
})
