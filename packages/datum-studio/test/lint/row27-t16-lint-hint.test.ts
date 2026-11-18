// @ts-nocheck vitest-typed source run under bun:test (bun-types matcher overloads differ); checked at run time.
// Swarm 1.3.5 row 27 (T-16, AC-T16-1..3; register §10.8): D16 names how to satisfy a non-slot required key, and
// studio_template_get lists the non-slot keys each tier requires with the same hint (`NON_SLOT_FILL_HINTS`).
// Before (base 85648d380c): the D16 detail ended at "(Tabel 3.2)" and studio_template_get printed skeleton slots only.
// Hint strings are written out literally here (register §10.8) so the red run fails on assertions, not on imports.
import { useStudioEnv } from '../ported/_env'; useStudioEnv();
import { beforeAll, describe, expect, it } from 'bun:test';
import type { NormDocSnapshot, ResolvedTemplate } from '@/lib/studio/contract';
import { lintStructure } from '@/lib/studio/engine/lint/structure';
import { CANONICAL_REQUIRED_BY_TIER } from '@/lib/studio/registry/sections';
import { composeV2 } from '@/lib/studio/services/compose';
import { canonicalTemplate } from '../ported/engine-core/fixtures';
import { datumSlots, defaultParams, e1, merge, skeletonInput } from '../ported/structure/_kit';
import { connect, reply } from '../ported/mcp/mcp-harness';

const COLOPHON_HINT =
  'fill the cover slot: studio_slot_fill slot "cover", payload {type: "cover", colophon: {left: {text}, right: {text}}} (cover.data.colophon); chapter import cannot';
const COVER_AUTO_HINT = 'automatic with the cover (fill or keep the cover slot)';
const CHAPTER_AUTO_HINT = 'automatic in chapters; do not set chapter header/footer mode to another value';

/** E1 (datum-gsp, TERBIT) through compose v2; `colophon` = the guide §5.7 cover payload. */
function composeE1(colophon?: Record<string, unknown>): NormDocSnapshot {
  const d = e1();
  if (colophon) d.sections.cover = { ...d.sections.cover, colophon };
  const slots = datumSlots();
  return composeV2({ source: merge(d, undefined, { slots }).doc, skeleton: skeletonInput(slots), params: defaultParams() }).snapshot as unknown as NormDocSnapshot;
}
const d16Fails = (snap: NormDocSnapshot, tpl: ResolvedTemplate, tier: 'TERBIT' | 'SERAH' = 'TERBIT') =>
  lintStructure(snap, tpl, tier).filter((i) => i.checkId === 'D16' && i.status === 'FAIL');

let KAN: ResolvedTemplate;
beforeAll(() => {
  KAN = canonicalTemplate();
});

describe('AC-T16-1: D16 detail names the fill route', () => {
  it('TERBIT datum-gsp without a colophon: issueStampColophon detail ends with "; isi: " + hint', () => {
    const fails = d16Fails(composeE1(), KAN);
    const f = fails.find((i) => /"issueStampColophon"/.test(i.detail ?? ''));
    expect(f).toBeDefined();
    expect(f.detail).toBe(`section wajib tier TERBIT "issueStampColophon" tidak ada (Tabel 3.2); isi: ${COLOPHON_HINT}`);
    expect(f.detail).toContain('studio_slot_fill');
    expect(f.detail).toContain('colophon');
  });

  it('a key without a hint (evidenceRail) keeps its old detail', () => {
    const tpl = { ...KAN, sectionPlan: { ...(KAN.sectionPlan as any), SERAH: { required: ['chapter', 'evidenceRail'], optional: [], forbidden: [] } } } as ResolvedTemplate;
    const d = e1();
    d.meta.tier = 'SERAH';
    const slots = datumSlots();
    const snap = composeV2({ source: merge(d, undefined, { slots, tier: 'SERAH' }).doc, skeleton: skeletonInput(slots), tier: 'SERAH', params: defaultParams() }).snapshot as unknown as NormDocSnapshot;
    const rail = d16Fails(snap, tpl, 'SERAH').filter((i) => /"evidenceRail"/.test(i.detail ?? ''));
    expect(rail.map((i) => i.detail)).toEqual(['section wajib tier SERAH "evidenceRail" tidak ada (Tabel 3.2)']);
  });
});

describe('AC-T16-2: following the hint clears D16 for issueStampColophon (regression anchor)', () => {
  it('cover slot with the guide §5.7 colophon payload: no issueStampColophon finding', () => {
    const snap = composeE1({ left: { text: 'Tim Survei GSP' }, right: { text: 'Terbitan A, 2026-10-23' } });
    expect(d16Fails(snap, KAN).filter((i) => /"issueStampColophon"/.test(i.detail ?? ''))).toEqual([]);
  });
});

describe('AC-T16-3: studio_template_get lists the non-slot keys each tier requires', () => {
  const SKELETON = { $schema: 'studio.skeleton/v1', slots: datumSlots() };
  const plan = (keys: readonly string[]) => ({ required: [...keys], optional: [], forbidden: [] });
  const R02 = {
    template: { slug: 'datum-gsp', name: 'DATUM GSP', latestVersionNo: 3, restricted: false, contractKind: null, description: 'uji' },
    version: {
      versionNo: 3,
      overrides: {},
      resolvedParams: { 'doc.defaultTier': 'TERBIT' },
      sectionPlan: { NOTA: plan(CANONICAL_REQUIRED_BY_TIER.NOTA), TERBIT: plan(CANONICAL_REQUIRED_BY_TIER.TERBIT), SERAH: plan(CANONICAL_REQUIRED_BY_TIER.SERAH) },
    },
    versions: [],
    definition: { $schema: 'studio.template/v2', skeleton: SKELETON },
  };

  it('text line "wajib tier TERBIT di luar slot: ... issueStampColophon (isi: ...)" and data.requiredNonSlot', async () => {
    const f = async (url: string) => reply(new URL(url).pathname === '/api/studio/templates/datum-gsp' ? { status: 200, body: R02 } : { status: 404, body: { code: 'ROUTE_NOT_FOUND' } });
    const { call } = await connect({ fetch: f as never, env: { STUDIO_AGENT_ID: 'cod-row27' } });
    const r = await call('studio_template_get', { slug: 'datum-gsp' });
    const line = r.text.split('\n').find((l: string) => l.trim().startsWith('wajib tier TERBIT di luar slot: '));
    expect(line).toBeDefined();
    expect(line).toContain(`issueStampColophon (isi: ${COLOPHON_HINT})`);
    expect(line).toContain(`sealBand (isi: ${COVER_AUTO_HINT})`);
    expect(line).toContain(`runningHead (isi: ${CHAPTER_AUTO_HINT})`);
    expect(r.text).toMatch(/wajib tier SERAH di luar slot: .*evidenceRail(,|$)/m);
    expect(r.text).not.toMatch(/wajib tier NOTA di luar slot/);
    expect(r.data.requiredNonSlot.TERBIT).toEqual(['runningHead', 'registerBlock', 'sealBand', 'spineString', 'datumRule', 'issueStampColophon']);
    expect(r.data.requiredNonSlot.SERAH).toContain('evidenceRail');
    expect(r.data.requiredNonSlot.NOTA).toBeUndefined();
  });

  it('a version without sectionPlan: no line, empty requiredNonSlot', async () => {
    const body = { ...R02, version: { ...R02.version, sectionPlan: undefined } };
    const f = async () => reply({ status: 200, body });
    const { call } = await connect({ fetch: f as never, env: { STUDIO_AGENT_ID: 'cod-row27' } });
    const r = await call('studio_template_get', { slug: 'datum-gsp' });
    expect(r.text).not.toContain('di luar slot');
    expect(r.data.requiredNonSlot).toEqual({});
  });
});
