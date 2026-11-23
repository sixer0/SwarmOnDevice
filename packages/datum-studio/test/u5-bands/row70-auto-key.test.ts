// Swarm 1.3.7 row 70 (spec F section 3, F1; owner decision U5; OQ-8 refuse): automatic key entries from the spec alone,
// merged with legend[] in both forms. Corpus cases are rebuilt from 02b samples 12.3 and 20.4 (CORPUS JSON, node
// `accent: true` mapped to `class.accent` as the corpus adapter does, spec F section 15).
import { describe, expect, test } from "bun:test";
import {
  autoKeyEntries,
  DEFAULT_KEY_LABEL,
  isKnownKeySymbol,
  keyGroupRefusal,
  KEY_LINE_ORDER,
  type KeyEntry,
} from "@/lib/studio/engine/diagram/core/key";
import { BAND_OVERFLOW_CHECK, KEY_GROUP_MAX } from "@/lib/studio/engine/diagram/core/bands";

type Spec = Parameters<typeof autoKeyEntries>[0];
const node = (id: string, extra: Record<string, unknown> = {}, cls: Record<string, unknown> = {}) => ({ id, label: id, class: cls, ...extra });
const edge = (from: string, to: string, kind: string) => ({ from, to, kind, label: `${from}-${to}` });
const brief = (es: KeyEntry[]) => es.map((e) => [e.symbol, e.label, e.labelSource, e.sample.kind, e.used]);

describe("row 70: corpus 12.3 (Riser Sistem Keamanan)", () => {
  // 13 nodes, one accent (core); edges data x7, control x4, sync x1; legend data/control/sync objects.
  const spec: Spec = {
    nodes: ["camp", "camb", "pids", "door", "fsw", "pidc", "acc", "ups", "vms", "nvr", "wall", "ops"].map((id) => node(id)).concat([node("core", {}, { accent: true })]),
    edges: [
      ...["data", "data", "control", "control", "data", "control", "control", "sync", "data", "data", "data", "data"].map((k, i) => edge(`a${i}`, `b${i}`, k)),
    ],
    legend: [
      { symbol: "data", label: "video dan data IP" },
      { symbol: "control", label: "sinyal alarm dan kendali" },
      { symbol: "sync", label: "catu daya" },
    ],
  };
  test("author labels on the three line kinds, accent subject added with its default label", () => {
    expect(brief(autoKeyEntries(spec))).toEqual([
      ["data", "video dan data IP", "author", "line", true],
      ["control", "sinyal alarm dan kendali", "author", "line", true],
      ["sync", "catu daya", "author", "line", true],
      ["accent-box", "subjek utama", "default", "box", true],
    ]);
  });
});

describe("row 70: corpus 20.4 (Plate B2 Dirancang Ulang)", () => {
  // 10 nodes, one accent (srv); edges data x5, accent x1, control x2, sync x1; legend data/control/sync objects.
  const spec: Spec = {
    nodes: ["kaf", "raw", "q", "c", "v", "l3", "l4", "l5", "l6"].map((id) => node(id)).concat([node("srv", {}, { accent: true })]),
    edges: ["data", "data", "data", "data", "data", "accent", "control", "control", "sync"].map((k, i) => edge(`a${i}`, `b${i}`, k)),
    legend: [
      { symbol: "data", label: "aliran utama" },
      { symbol: "control", label: "cabang tata kelola" },
      { symbol: "sync", label: "provenans" },
    ],
  };
  test("the accent line the corpus key left out is printed (canonical line order), then the accent box", () => {
    const es = autoKeyEntries(spec);
    expect(brief(es)).toEqual([
      ["data", "aliran utama", "author", "line", true],
      ["control", "cabang tata kelola", "author", "line", true],
      ["sync", "provenans", "author", "line", true],
      ["accent", "jalur utama", "default", "line", true],
      ["accent-box", "subjek utama", "default", "box", true],
    ]);
    expect(es[3].sample).toEqual({ kind: "line", edgeKind: "accent" });
    expect(es[4].sample).toEqual({ kind: "box", style: "accent" });
  });
});

describe("row 70: SA figure F-A10 shape (data + sync edges, no legend)", () => {
  test("two auto entries with default labels", () => {
    const spec: Spec = { nodes: [node("a"), node("b"), node("c")], edges: [edge("a", "b", "data"), edge("b", "c", "sync"), edge("a", "c", "data")] };
    expect(brief(autoKeyEntries(spec))).toEqual([
      ["data", "aliran data", "default", "line", true],
      ["sync", "sinkronisasi", "default", "line", true],
    ]);
    expect(autoKeyEntries(spec, { lang: "EN" }).map((e) => e.label)).toEqual(["data flow", "synchronisation"]);
  });
});

describe("row 70: when a key is printed (spec F 3.3)", () => {
  test("one meaning only, no legend: no key (1.3.6 bytes kept)", () => {
    expect(autoKeyEntries({ nodes: [node("a"), node("b")], edges: [edge("a", "b", "data"), edge("b", "a", "data")] })).toEqual([]);
    expect(autoKeyEntries({ nodes: [node("a", {}, { accent: true })], edges: [] })).toEqual([]);
    expect(autoKeyEntries({ nodes: [] })).toEqual([]);
  });
  test("one meaning plus a non-empty legend: key printed", () => {
    const es = autoKeyEntries({ nodes: [node("a"), node("b")], edges: [edge("a", "b", "data")], legend: ["data = aliran"] });
    expect(brief(es)).toEqual([["data", "data = aliran", "author", "line", true]]);
  });
  test("a single node symbol or printed mark always needs a key", () => {
    const sym = autoKeyEntries({ nodes: [node("b", { symbol: "IEC:Battery " })] });
    expect(brief(sym)).toEqual([["iec:battery", "iec:battery = Baterai (IEC 60617 DB)", "default", "glyph", true]]);
    const mark = autoKeyEntries({ nodes: [node("v", { mark: "PEMASOK" }), node("w", { mark: "TERUKUR" })] });
    expect(brief(mark)).toEqual([["PEMASOK", "PEMASOK", "default", "glyph", true]]);
    expect(mark[0].sample).toEqual({ kind: "glyph", symbol: "◇" });
  });
});

describe("row 70: meanings detected from the spec", () => {
  test("all six line kinds in canonical order, boxes, symbols in node order, marks", () => {
    const spec: Spec = {
      nodes: [
        node("s1", { symbol: "sec:ptz" }),
        node("s2", { symbol: "sec:camera" }),
        node("s3", { symbol: "sec:ptz" }),
        node("x1", { external: true }),
        node("x2", {}, { secondary: true }),
        node("x3", {}, { accent: true }),
        node("m1", { mark: "PUSTAKA" }),
      ],
      edges: ["verify", "alert", "accent", "sync", "control", "data", "data"].map((k, i) => edge(`a${i}`, `b${i}`, k)),
    };
    const es = autoKeyEntries(spec);
    expect(es.map((e) => [e.group, e.symbol])).toEqual([
      ...KEY_LINE_ORDER.map((k) => ["lines", k]),
      ["boxes", "accent-box"],
      ["boxes", "secondary"],
      ["boxes", "external"],
      ["symbols", "sec:ptz"],
      ["symbols", "sec:camera"],
      ["marks", "PUSTAKA"],
    ]);
    expect(es.find((e) => e.symbol === "sec:ptz")!.label).toBe("sec:ptz = Kamera PTZ, bukan simbol standar");
    expect(es.filter((e) => e.group === "lines").map((e) => e.label)).toEqual(KEY_LINE_ORDER.map((k) => DEFAULT_KEY_LABEL.ID[k]));
  });
  test("external from class.external or shape shadowed; node-level external=false wins over class", () => {
    const k = (n: object) => autoKeyEntries({ nodes: [n], legend: ["x"] }).map((e) => e.symbol);
    expect(k(node("a", {}, { external: true }))).toContain("external");
    expect(k(node("a", { shape: "shadowed" }))).toContain("external");
    expect(k(node("a", { external: false }, { external: true }))).not.toContain("external");
  });
  test("an unknown node symbol or edge kind is not a meaning (the build refuses it)", () => {
    expect(autoKeyEntries({ nodes: [node("a", { symbol: "iec:nope" })], edges: [edge("a", "a", "bogus")] })).toEqual([]);
  });
});

describe("row 70: merge with legend[] (spec F 3.4)", () => {
  const base: Spec = { nodes: [node("a"), node("b")], edges: [edge("a", "b", "data"), edge("b", "a", "control")] };
  test("legacy string rows name meanings by whole word; the whole string becomes the label", () => {
    const es = autoKeyEntries({ ...base, legend: ["control = perintah", "Data = paket IP"] });
    expect(brief(es)).toEqual([
      ["data", "Data = paket IP", "author", "line", true],
      ["control", "control = perintah", "author", "line", true],
    ]);
  });
  test("word match is tighter than includes: 'metadata' and 'data-lake' do not name data", () => {
    const es = autoKeyEntries({ ...base, legend: ["metadata = katalog", "data-lake = gudang"] });
    expect(brief(es)).toEqual([
      ["data", "aliran data", "default", "line", true],
      ["control", "kendali", "default", "line", true],
      ["", "metadata = katalog", "author", "none", false],
      ["", "data-lake = gudang", "author", "none", false],
    ]);
  });
  test("object entry beats a legacy row for the same meaning; the row is kept as text", () => {
    const es = autoKeyEntries({ ...base, legend: ["data = lama", { symbol: "data", label: "baru" }] });
    expect(brief(es)).toEqual([
      ["data", "baru", "author", "line", true],
      ["control", "kendali", "default", "line", true],
      ["", "data = lama", "author", "none", false],
    ]);
  });
  test("known but unused meaning: text-only, used false; unknown symbol: sample none; order objects then strings", () => {
    const es = autoKeyEntries({
      ...base,
      legend: ["catatan bebas", { symbol: "future", label: "rencana" }, { symbol: "alert", label: "alarm" }, { symbol: "pemasok", label: "klaim pemasok" }],
    });
    expect(brief(es)).toEqual([
      ["data", "aliran data", "default", "line", true],
      ["control", "kendali", "default", "line", true],
      ["future", "rencana", "author", "none", false],
      ["alert", "alarm", "author", "none", false],
      ["PEMASOK", "klaim pemasok", "author", "none", false],
      ["", "catatan bebas", "author", "none", false],
    ]);
    expect(es.find((e) => e.symbol === "alert")!.group).toBe("lines");
    expect(es.find((e) => e.symbol === "future")!.group).toBe("symbols");
  });
  test("a printed mark is named by its glyph in a legacy row (as DATUM-34 accepts)", () => {
    const es = autoKeyEntries({ nodes: [node("v", { mark: "PEMASOK" })], legend: ["◇ = klaim pemasok"] });
    expect(brief(es)).toEqual([["PEMASOK", "◇ = klaim pemasok", "author", "glyph", true]]);
  });
  test("a legacy row naming a node symbol keeps the 1.3.6 text and gets the glyph sample", () => {
    const es = autoKeyEntries({ nodes: [node("b", { symbol: "iec:battery" })], legend: ["iec:battery = baterai cadangan"] });
    expect(brief(es)).toEqual([["iec:battery", "iec:battery = baterai cadangan", "author", "glyph", true]]);
  });
  test("no duplicates: identical repeats collapse, each detected meaning appears once with a sample", () => {
    const es = autoKeyEntries({
      ...base,
      legend: [{ symbol: "data", label: "x" }, { symbol: "DATA", label: "x" }, "control = y", "control = y"],
    });
    expect(brief(es)).toEqual([
      ["data", "x", "author", "line", true],
      ["control", "control = y", "author", "line", true],
    ]);
    const sampled = es.filter((e) => e.sample.kind !== "none").map((e) => e.symbol);
    expect(new Set(sampled).size).toBe(sampled.length);
  });
  test("nothing is dropped: every legend text is printed exactly once", () => {
    const legend = ["data = a", { symbol: "control", label: "b" }, { symbol: "hidden", label: "c" }, "bebas d", { symbol: "verify", label: "e" }];
    const labels = autoKeyEntries({ ...base, legend }).map((e) => e.label);
    for (const t of ["data = a", "b", "c", "bebas d", "e"]) expect(labels.filter((l) => l === t).length).toBe(1);
  });
  test("unvalidated input is read defensively", () => {
    const es = autoKeyEntries({ nodes: [{ id: "a" }, null as unknown as object], edges: [{}, edge("a", "a", "data"), edge("a", "a", "sync")], legend: [42 as unknown as string, { symbol: "", label: "z" } as never] });
    expect(es.map((e) => e.symbol)).toEqual(["data", "sync"]);
  });
});

describe("row 70: isKnownKeySymbol", () => {
  test("edge kinds, boxes, printed marks and registry symbols are known; the rest is not", () => {
    for (const s of ["data", "Verify", "accent-box", "secondary", "external", "PUSTAKA", "pemasok", "iec:battery", "sec:ptz"]) expect(isKnownKeySymbol(s)).toBe(true);
    for (const s of ["future", "hidden", "TERUKUR", "iec:nope", ""]) expect(isKnownKeySymbol(s)).toBe(false);
  });
});

describe("row 70: OQ-8 group cap (refuse above KEY_GROUP_MAX)", () => {
  const secIds = ["sec:camera", "sec:ptz", "sec:pir", "sec:fence", "sec:reader", "sec:barrier", "sec:mast"];
  const iecIds = ["iec:breaker", "iec:disconnector", "iec:contactor", "iec:switch", "iec:changeover", "iec:fuse", "iec:generator", "iec:motor"];
  test("exactly 7 drawn symbols in a group passes", () => {
    const es = autoKeyEntries({ nodes: secIds.map((s, i) => node(`n${i}`, { symbol: s })) });
    expect(es.length).toBe(KEY_GROUP_MAX);
    expect(keyGroupRefusal(es)).toBeNull();
  });
  test("8 drawn symbols in one group refuses with DATUM-33-pita details (reason entries)", () => {
    const es = autoKeyEntries({ nodes: iecIds.map((s, i) => node(`n${i}`, { symbol: s })) });
    const r = keyGroupRefusal(es);
    expect(r).not.toBeNull();
    expect(r).toMatchObject({ checkId: BAND_OVERFLOW_CHECK, group: "symbols", band: "key", reason: "entries", limit: 7, measured: 8, escape: ["refuse"] });
  });
  test("text-only entries do not count toward the cap (a long 1.3.6 text legend is not newly refused)", () => {
    const legend = Array.from({ length: 12 }, (_, i) => `catatan ${i}`);
    const es = autoKeyEntries({ nodes: [node("a")], legend });
    expect(es.length).toBe(12);
    expect(keyGroupRefusal(es)).toBeNull();
  });
});
