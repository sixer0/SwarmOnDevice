// Swarm 1.3.5 row 25 (T-13): orphan `datum-studio-render-*` work folders in the temp root.
//
// Before: `withSandboxedPage` made `datum-studio-render-XXXXXX` per page operation and removed it only
// in `finally`, so a process killed mid-render left the folder behind forever, and the name carried no
// owner, so nothing could tell an orphan from another live instance's folder.
// After: the folder is `datum-studio-render-p<pid>-XXXXXX`; `openHostStore` sweeps the temp root right
// after `failInterruptedRenderJobs()`: owner dead (ESRCH) -> removed; owner alive, EPERM or our own pid
// -> kept; unmarked (pre-1.3.5) folder older than 24 h -> removed, younger -> kept.
//
// Isolation: every case runs with a private TMPDIR (os.tmpdir() reads the environment per call), and
// the store, its log and every folder live under it. Nothing outside it is listed or removed.
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { closeHostStore, openHostStore } from "../../src/store-bridge/log.ts";
import type { SqliteStudioStore } from "../../src/store/index.ts";
import * as browser from "../../vendor/src/lib/studio/engine/browser";
import * as runtime from "../../vendor/src/lib/studio/engine/browser/runtime";

const PREFIX = "datum-studio-render-";
const OWNED = /^datum-studio-render-p(\d+)-[A-Za-z0-9]{6}$/;
const GOOD_INFO = { electron: "42.3.3", chrome: "142.0.0.0", sandbox: true, contextIsolation: true, nodeIntegration: false, network: "blocked", scripts: ["studio.measure"] };
const RESULT = { paged: true, pageCount: 1, truncated: false, elements: [{ kind: "page", page: 1 }] };
const HOUR = 3_600_000;

const savedTmp = process.env.TMPDIR;
let base = "";
let tmp = "";
const children: ChildProcess[] = [];

function alive(pid: number): "alive" | "dead" | "eperm" {
  try {
    process.kill(pid, 0);
    return "alive";
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM" ? "eperm" : "dead";
  }
}

/** A pid that existed and has exited: kill(pid, 0) now throws ESRCH. */
function deadPid(): number {
  for (let i = 0; i < 5; i++) {
    const r = spawnSync("/bin/sh", ["-c", "echo $$"], { encoding: "utf8" });
    const pid = Number(r.stdout.trim());
    if (Number.isSafeInteger(pid) && pid > 1 && alive(pid) === "dead") return pid;
  }
  throw new Error("no dead pid found");
}

function liveChild(): number {
  const c = spawn("/bin/sleep", ["60"], { stdio: "ignore" });
  children.push(c);
  if (!c.pid || alive(c.pid) !== "alive") throw new Error("live child did not start");
  return c.pid;
}

function folder(name: string, ageMs = 0): string {
  const d = path.join(tmp, name);
  mkdirSync(d);
  writeFileSync(path.join(d, "page.html"), "<html></html>");
  if (ageMs > 0) {
    const t = new Date(Date.now() - ageMs);
    utimesSync(d, t, t);
  }
  return d;
}

function rendered(): string[] {
  return readdirSync(tmp).filter((n) => n.startsWith(PREFIX)).sort();
}

async function openStore(tag: string): Promise<{ store: SqliteStudioStore; logFile: string }> {
  const root = path.join(tmp, `store-${tag}`);
  const logFile = path.join(tmp, "logs", `${tag}.jsonl`);
  const store = await openHostStore(root, { release: "1.3.5", logFile });
  return { store, logFile };
}

function logLines(file: string): Array<{ level: string; source: string; message: string; context?: Record<string, unknown> }> {
  return readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

beforeAll(() => {
  base = realpathSync(mkdtempSync(path.join(tmpdir(), "row25-t13-")));
});

afterEach(() => {
  runtime.setRenderBridgeTransport(null);
  runtime.setBrowserLogSink(null);
  for (const c of children.splice(0)) c.kill("SIGKILL");
  if (tmp && existsSync(tmp)) {
    spawnSync("/bin/chmod", ["-R", "u+rwx", tmp]);
    rmSync(tmp, { recursive: true, force: true });
  }
  if (savedTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = savedTmp;
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

function privateTmp(tag: string): void {
  tmp = path.join(base, tag);
  mkdirSync(tmp);
  process.env.TMPDIR = tmp;
  expect(realpathSync(tmpdir())).toBe(tmp);
}

describe("row 25 T-13: openHostStore sweeps orphan render work folders", () => {
  test("AC-T13-1: dead-owner and 48 h legacy folders go; live, EPERM, own-pid and fresh legacy folders stay", async () => {
    privateTmp("ac1");
    const dead = deadPid();
    const live = liveChild();
    const names = {
      dead: `${PREFIX}p${dead}-abc123`,
      live: `${PREFIX}p${live}-abc123`,
      own: `${PREFIX}p${process.pid}-abc123`,
      legacyOld: `${PREFIX}Old123`,
      legacyFresh: `${PREFIX}New123`,
      unrelated: "something-else-abc123",
    };
    folder(names.dead);
    folder(names.live);
    folder(names.own);
    folder(names.legacyOld, 48 * HOUR);
    folder(names.legacyFresh);
    folder(names.unrelated, 48 * HOUR);
    // pid 1 answers EPERM to an unprivileged kill(1, 0): an owner we cannot signal is treated as alive.
    const epermCase = alive(1) === "eperm";
    const eperm = `${PREFIX}p1-abc123`;
    if (epermCase) folder(eperm);

    const { store, logFile } = await openStore("ac1");
    try {
      const kept = [names.live, names.own, names.legacyFresh, ...(epermCase ? [eperm] : [])].sort();
      expect(rendered()).toEqual(kept);
      expect(existsSync(path.join(tmp, names.unrelated))).toBe(true);
      const sweep = logLines(logFile).filter((l) => l.message.startsWith("render workdir sweep: removed"));
      expect(sweep.map((l) => l.message)).toEqual(["render workdir sweep: removed 2"]);
      expect(sweep[0].level).toBe("info");
    } finally {
      await closeHostStore(store);
    }
  });

  test("AC-T13-3: an unremovable entry is logged and skipped; the sweep never throws", async () => {
    privateTmp("ac3");
    const dead = deadPid();
    const stuck = folder(`${PREFIX}p${dead}-Stuck1`);
    // A read-only sub-folder with a file in it: rm cannot unlink the file (EACCES), so the folder stays.
    const inner = path.join(stuck, "inner");
    mkdirSync(inner);
    writeFileSync(path.join(inner, "x"), "x");
    chmodSync(inner, 0o500);
    const gone = folder(`${PREFIX}p${dead}-Gone12`);

    expect(() => runtime.sweepRenderWorkdirs()).not.toThrow();
    // Fresh folder for the store-level check (the direct call above already removed `gone`).
    expect(existsSync(gone)).toBe(false);
    const gone2 = folder(`${PREFIX}p${dead}-Gone34`);
    const { store, logFile } = await openStore("ac3");
    try {
      expect(existsSync(stuck)).toBe(true);
      expect(existsSync(gone2)).toBe(false);
      const lines = logLines(logFile);
      const failed = lines.filter((l) => l.level === "warn" && l.message.startsWith("render workdir sweep: could not remove"));
      expect(failed).toHaveLength(1);
      expect(failed[0].message).toContain(path.basename(stuck));
      expect(lines.filter((l) => l.message.startsWith("render workdir sweep: removed")).map((l) => l.message)).toEqual(["render workdir sweep: removed 1"]);
    } finally {
      chmodSync(inner, 0o700);
      await closeHostStore(store);
    }
  });

  test("AC-T13-3: a missing or unreadable temp root returns [] and does not throw", () => {
    privateTmp("ac3b");
    process.env.TMPDIR = path.join(tmp, "does-not-exist");
    expect(runtime.sweepRenderWorkdirs()).toEqual([]);
  });

  test("AC-T13-2: a page operation works in a p<pid>-marked folder and removes it afterwards", async () => {
    privateTmp("ac2");
    const seenDirs: string[] = [];
    runtime.setRenderBridgeTransport(async (req) => {
      if (req.op === "hello") return { ok: true, ...GOOD_INFO };
      if (req.op !== "checkPage") return { ok: false, code: "UNKNOWN_OP", message: "?" };
      const dir = path.dirname(String(req.src ?? ""));
      seenDirs.push(dir);
      expect(existsSync(dir)).toBe(true);
      return { ok: true, script: "studio.measure", result: RESULT };
    });
    await browser.measureLayout(`<html><body><div class="page">a</div></body></html>`);
    expect(seenDirs).toHaveLength(1);
    const name = path.basename(seenDirs[0]);
    const m = OWNED.exec(name);
    expect(m).not.toBeNull();
    expect(Number(m?.[1])).toBe(process.pid);
    expect(realpathSync(path.dirname(seenDirs[0]))).toBe(tmp);
    expect(existsSync(seenDirs[0])).toBe(false);
    expect(rendered()).toEqual([]);
  });
});
