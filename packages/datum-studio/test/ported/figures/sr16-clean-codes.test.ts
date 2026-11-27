// Swarm 1.3.8 row 101 (SR-16, register N-43): "clean" in the SVG manifest admits only the REPORT codes in
// CLEAN_NOTICE_CODES. A diagram whose only notice is KEY_DEFAULT_ROWS_DROPPED lost content and is not clean.
import { useStudioEnv } from '../_env'; useStudioEnv(); // host env for the chart renders in parityRenders
import { describe, expect, it } from 'bun:test';
import { CLEAN_NOTICE_CODES, isCleanDiagramGeometry, parityRenders } from './_svgManifest';

describe('SR-16 clean notice codes', () => {
  it('KEY_DEFAULT_ROWS_DROPPED alone is not clean and is never on the list', () => {
    expect(CLEAN_NOTICE_CODES.has('KEY_DEFAULT_ROWS_DROPPED')).toBe(false);
    expect(isCleanDiagramGeometry([{ checkId: 'KEY_DEFAULT_ROWS_DROPPED', status: 'REPORT' }])).toBe(false);
  });

  it('listed layout notices stay clean; unlisted, GEOM_* and AUTO_FIT do not', () => {
    expect(isCleanDiagramGeometry(undefined)).toBe(true);
    expect(isCleanDiagramGeometry([])).toBe(true);
    expect(isCleanDiagramGeometry([{ checkId: 'KEY_LAYOUT', status: 'REPORT' }, { checkId: 'LABEL_MOVED', status: 'REPORT' }])).toBe(true);
    expect(isCleanDiagramGeometry([{ checkId: 'KEY_LAYOUT', status: 'REPORT' }, { checkId: 'KEY_DEFAULT_ROWS_DROPPED', status: 'REPORT' }])).toBe(false);
    expect(isCleanDiagramGeometry([{ checkId: 'SOME_NEW_NOTICE', status: 'REPORT' }])).toBe(false);
    expect(isCleanDiagramGeometry([{ checkId: 'GEOM_EDGE_SHARED', status: 'REPORT' }])).toBe(false);
    expect(isCleanDiagramGeometry([{ checkId: 'KEY_LAYOUT', status: 'FAIL' }])).toBe(false);
    expect(isCleanDiagramGeometry([{ checkId: 'AUTO_FIT', status: 'REPORT' }])).toBe(false);
  });

  it('the ">= 6 clean diagrams" floor still holds', () => {
    expect(parityRenders().filter((r) => r.id.startsWith('diagram/') && r.clean).length).toBeGreaterThanOrEqual(6);
  });
});
