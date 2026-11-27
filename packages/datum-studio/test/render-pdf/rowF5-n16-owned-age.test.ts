// Swarm 1.3.5 follow-up F-5 (review backlog N16): a `datum-studio-render-p<pid>-*` work folder whose pid has been
// reused by an unrelated live process was kept for ever (owned folders had no age cap). A page operation lasts at most
// STUDIO_CHROMIUM_TIMEOUT_MS and removes its folder in `finally`, so an owned folder older than 7 days cannot belong to
// a live operation: the sweep now removes it even when the pid answers alive (or EPERM). This process's own folders
// are never removed, whatever their age.
//
// Isolation as in row25-t13-render-sweep.test.ts: a private TMPDIR per case; nothing outside it is listed or removed.
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as runtime from "../../vendor/src/lib/studio/engine/browser/runtime";

const PREFIX = "datum-studio-render-";
const DAY = 86_400_000;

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

/** Stands in for an unrelated process that was handed a pid an old Swarm once had. */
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

beforeAll(() => {
  base = realpathSync(mkdtempSync(path.join(tmpdir(), "rowF5-n16-")));
});

afterEach(() => {
  runtime.setBrowserLogSink(null);
  for (const c of children.splice(0)) c.kill("SIGKILL");
  if (tmp && existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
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

describe("F-5 N16: owned render work folders have a 7-day age cap", () => {
  test("live-pid folder older than 7 days goes; younger live-pid folder and own-pid folders of any age stay", () => {
    privateTmp("age");
    const live = liveChild();
    const names = {
      liveOld: `${PREFIX}p${live}-Old123`,
      liveFresh: `${PREFIX}p${live}-New123`,
      liveSixDays: `${PREFIX}p${live}-Six123`,
      ownOld: `${PREFIX}p${process.pid}-Old123`,
      ownFresh: `${PREFIX}p${process.pid}-New123`,
    };
    folder(names.liveOld, 8 * DAY);
    folder(names.liveFresh);
    folder(names.liveSixDays, 6 * DAY);
    folder(names.ownOld, 30 * DAY);
    folder(names.ownFresh);
    // pid 1 answers EPERM to an unprivileged kill(1, 0): kept while young, removed once older than the cap.
    const epermCase = alive(1) === "eperm";
    const epermOld = `${PREFIX}p1-Old123`;
    const epermFresh = `${PREFIX}p1-New123`;
    if (epermCase) {
      folder(epermOld, 8 * DAY);
      folder(epermFresh);
    }

    const removed = runtime.sweepRenderWorkdirs(() => {});
    expect(removed.sort()).toEqual([names.liveOld, ...(epermCase ? [epermOld] : [])].sort());
    expect(rendered()).toEqual([names.liveFresh, names.liveSixDays, names.ownFresh, names.ownOld, ...(epermCase ? [epermFresh] : [])].sort());
  });
});
