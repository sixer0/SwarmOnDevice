// @ts-nocheck row42 W13: vitest-typed source run under bun:test (bun-types matcher overloads differ); checked at run time.
// Ported by Swarm row 42 from gsp-datacenter b0ae7a7 tests/unit/studio/figures/_svgManifest.ts (see test/ported/README.md).
// ENG-FIX #3 (review ronde 4 #3): penjaga byte-identik di repo. Render fixture paritas chart
// (`tests/parity/fixtures/chart`, gaya datum + gallery) dan diagram (`tests/parity/fixtures/diagram`
// + `garis_a`, rilis + draf). Render "bersih" = render pertama yang lint-bersih dan dikembalikan apa
// adanya (chart: tanpa isu AUTO_FIT/GEOM_*; diagram: tanpa `report.geometry`). Sidik sha256 render
// bersih dikunci di `__fixtures__/clean-svg-manifest.json`. Murni lokal dan deterministik.
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { StudioDiagramV1 } from '@/lib/studio/contract';
import { renderChart } from '@/lib/studio/engine/chart/core';
import { buildDiagramSvg } from '@/lib/studio/engine/diagram/build';
import { PARITY_CHART_DIR, PARITY_DIAGRAM_DIR, clone, readJson } from './_helpers';

export const CLEAN_SVG_MANIFEST = path.join(__dirname, '__fixtures__', 'clean-svg-manifest.json');

export interface ParityRender {
  id: string;
  svg: string;
  clean: boolean;
}

export interface CleanSvgManifest {
  note: string;
  /** Render lint-bersih: wajib byte-identik. */
  renders: Record<string, string>;
  /** Render fit (render pertama bercacat): terkunci; perubahan sah memperbarui manifest. */
  fitted: Record<string, string>;
}

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

const jsonFiles = (dir: string): string[] =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort();

/**
 * Swarm 1.3.8 row 101 (SR-16, register N-43): the REPORT codes that only describe layout and lose no content. Built
 * from the distinct REPORT codes the parity diagrams print (row 101 report). A REPORT code not listed here makes a
 * diagram not clean. KEY_DEFAULT_ROWS_DROPPED is never listed: rows of the key were dropped (content lost, U8).
 */
export const CLEAN_NOTICE_CODES: ReadonlySet<string> = new Set([
  'KEY_LAYOUT', // the key took more than one line (columns or wrap); every row is still printed
  'EDGE_LANES', // overlapping connector segments moved to their own lanes; no connector removed
  'LABEL_MOVED', // edge labels moved to a collision-free spot; text unchanged
  'LABEL_LEADER', // an edge label moved away with a leader line to its edge; text unchanged
  'RACK_ROUTE', // rack connectors routed in the lane beside the rack body; no connector removed
]);
// Seen in the parity diagrams but not admitted: LABEL_NUMBERED (label text replaced by a number + note) and
// ZONE_LABEL_CLAMP (a zone label wider than the sheet stays outside it). Both change what the reader sees in place.

/** Clean diagram = not auto-fitted, and every geometry entry is a REPORT notice whose code is in CLEAN_NOTICE_CODES. */
export function isCleanDiagramGeometry(geometry: ReadonlyArray<{ checkId: string; status?: string }> | undefined): boolean {
  const list = geometry ?? [];
  if (list.some((g) => g.checkId === 'AUTO_FIT')) return false;
  return list.every((g) => g.status === 'REPORT' && CLEAN_NOTICE_CODES.has(g.checkId));
}

/** Semua render fixture paritas yang berhasil dirakit (penolakan dilewati), urutan tetap. */
export function parityRenders(): ParityRender[] {
  const out: ParityRender[] = [];
  for (const f of jsonFiles(PARITY_CHART_DIR)) {
    const spec = readJson<Record<string, unknown>>(path.join(PARITY_CHART_DIR, f));
    for (const style of ['datum', 'gallery']) {
      let r: ReturnType<typeof renderChart>;
      try {
        r = renderChart({ ...clone(spec), style } as never);
      } catch {
        continue;
      }
      const clean = !r.report.issues.some((i) => i.checkId === 'AUTO_FIT' || i.checkId.startsWith('GEOM_'));
      out.push({ id: `chart/${f}@${style}`, svg: r.svg, clean });
    }
  }
  const dgFiles = [...jsonFiles(PARITY_DIAGRAM_DIR), ...jsonFiles(path.join(PARITY_DIAGRAM_DIR, 'garis_a')).map((f) => `garis_a/${f}`)];
  for (const f of dgFiles) {
    const spec = readJson<StudioDiagramV1>(path.join(PARITY_DIAGRAM_DIR, f));
    for (const release of [true, false]) {
      let r: ReturnType<typeof buildDiagramSvg>;
      try {
        r = buildDiagramSvg(clone(spec), { release });
      } catch {
        continue;
      }
      // 1.3.7 row 116 (C61): a REPORT notice (e.g. KEY_LAYOUT, a key on more than one line) is not a defect; a diagram
      // whose only geometry entries are REPORT notices counts as clean. The ">= 6 clean diagrams" floor stays.
      // GEOM_* geometry-lint findings stay defects, and an AUTO_FIT render stays "fitted" (that is what fitted records).
      // 1.3.8 row 101 (SR-16): only REPORT codes in CLEAN_NOTICE_CODES count as clean (see isCleanDiagramGeometry).
      out.push({ id: `diagram/${f}@${release ? 'rel' : 'draft'}`, svg: r.svg, clean: isCleanDiagramGeometry(r.report.geometry) });
    }
  }
  return out;
}

/**
 * Swarm 1.3.8 row 123a (P-9): the F11 kind fixtures (rows 62, 64, 65b, 68, 69b, 70b, 72; `dg_*.json` in their own test
 * folders). They stay out of the parity folder, which is the legacy corpus (f11a legacy invariant, a02 and row153 count
 * 118 renders), and are locked in the manifest under the id `diagram/f11/<folder>/<file>@rel|draft`.
 */
const F11_FIXTURE_DIRS = ['f11-sld', 'f11-sequence', 'f11-gatetree', 'rel138-f11b'];
export function f11FixtureRenders(): ParityRender[] {
  return F11_FIXTURE_DIRS.flatMap((d) => {
    const dir = path.join(__dirname, '..', '..', d, 'fixtures');
    return jsonFiles(dir)
      .filter((f) => f.startsWith('dg_'))
      .flatMap((f) =>
        [true, false].flatMap((release) => {
          try {
            const r = buildDiagramSvg(clone(readJson<StudioDiagramV1>(path.join(dir, f))), { release });
            return [{ id: `diagram/f11/${d}/${f}@${release ? 'rel' : 'draft'}`, svg: r.svg, clean: isCleanDiagramGeometry(r.report.geometry) }];
          } catch {
            return [];
          }
        }),
      );
  });
}

/** What the clean-svg manifest locks: the parity renders plus the F11 kind fixtures (row 123a). */
export const manifestRenders = (): ParityRender[] => [...parityRenders(), ...f11FixtureRenders()];
