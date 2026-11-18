# Spike S5: Word and Excel live probes for 1.3.5 (rows S5a, S5)

Throwaway code for the owner live check OS-1 (spec `masterplan/01_specs.md` §1, AC-S5-1..11) of
task `docs/2026-11-18_swarm_1_3_5_patch`. Built by row S5a, **run** by row S5 with the owner
present. Nothing here is production code, nothing in `src/` imports it, and the desktop stage
copies only `dist/pane` and the production manifest (see the prep doc, section 6).

Owner run sheet: `docs/2026-11-18_swarm_1_3_5_patch/test/s5/01_probe_prep.md`.

| File | Purpose |
|---|---|
| `gen-certs.ts` | Name-constrained spike CA + `localhost` leaf + icons, as `../s1-s2/gen-certs.ts`, but CN `Swarm S5 Probe Local CA (spike)` (does not contain the production CN) and no example.com leaf. Never touches the keychain |
| `server.ts` | HTTPS on `127.0.0.1` and `::1`, port 46335 (`SPIKE_PORT`); `SPIKE_HTTP=1` = plain HTTP on 127.0.0.1 for the dry run. Refuses 46317 (installed Swarm bridge). Serves `/s5/` with the RC-6 CSP; `POST /s5/log` appends the result JSON to `<out>/access.log` |
| `index.html`, `probe.js` | Probe page (no build step, `// @ts-check`). One result per probe id, shown as a table and as copyable JSON, also POSTed to `/s5/log` |
| `make-probe-files.ts` | Writes `s5-word-probe.docx` and `s5-excel-probe.xlsx` (synthetic markers only), byte-reproducibly |
| `manifest-s5.xml` | Spike manifest, Id `82ad9774-72db-430e-a46a-728689c44812` (new), Document + Workbook, `https://localhost:46335/s5/index.html`. Placed in the wef folders as `swarm-office-probe-s5.xml` |
| `dry-run.mjs` | Headless Chromium check without Office: Office.js absent, no host, and a failing Word stub |
| `tsconfig.json` | `tsgo --noEmit -p tsconfig.json` checks the TS files and `probe.js` (office-js types) |

## Probe ids

| Id | Host | Records |
|---|---|---|
| AC-S5-1 | Word | `isSetSupported` WordApi 1.4 and 1.6 (all WordApi 1.1-1.9 and WordApiDesktop 1.1-1.4 in `value`) |
| AC-S5-2 | Word | `getReviewedText("Current")` on P2 (tracked insert + delete); call exists |
| AC-S5-3 | Word | mode before/after, `trackAll` set, `insertText` at P1 end, mode restored, one `Word.run`; tracked-change count before/after (WordApi 1.6); post-change read-back (`text`, reviewed Current/Original) |
| AC-S5-4 | Word | author of the probe revision, classified (`fixture`/`empty`/`generic:*`/`named (redacted)`) plus the owner's answer (signed-in user / other) |
| AC-S5-5 | Word | `body.search()` with 255 and 256 characters: accepted/refused |
| AC-S5-6 | Word | `paragraph.text` of P3 (hidden run + tracked deletion): does hidden / deleted text appear |
| AC-S5-7 | Excel | `Excel.run({ mergeUndoGroup: true })` writing D1:E2 in two syncs; owner Cmd+Z once; restored yes/partial/no |
| AC-S5-8 | Excel | `values = [["S5-NEW-G1"],[null],["S5-NEW-G3"]]` on G1:G3: G2 unchanged |
| AC-S5-9 | Excel | `workbook.names` lists `S5HiddenName` |
| AC-S5-10 | Excel | `=SEQUENCE(5)` in I1, `getSpillingToRangeOrNullObject` address |
| AC-S5-11w / 11x | Word / Excel | `http://x.example/a` inserted (Word, under tracking) / written to K1: hyperlink created |
| X-W-UNDO | Word | extra: one Cmd+Z after the AC-S5-3 batch removes the insert; mode after |
| X-X-FORMULA | Excel | extra: `formulas = [["=SUM(1,2)"]]` in L1, read-back |
| X-X-USED | Excel | extra: used range of every sheet incl. hidden and very hidden |

## Checks run by row S5a (no keychain, no Office)

```sh
cd packages/office-addin/test/spikes/s5
../../../node_modules/.bin/tsgo --noEmit -p tsconfig.json
bun make-probe-files.ts $TMPDIR/a && bun make-probe-files.ts $TMPDIR/b && shasum -a 256 $TMPDIR/a/* $TMPDIR/b/*
SPIKE_HTTP=1 SPIKE_PORT=46399 bun server.ts $TMPDIR/s5-dry      # other shell; needs local port binding
PLAYWRIGHT_CORE=<repo>/node_modules/.bun/playwright-core@1.59.1/node_modules/playwright-core/index.mjs \
PW_EXECUTABLE=~/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell \
  bun dry-run.mjs http://127.0.0.1:46399/s5/index.html
```
