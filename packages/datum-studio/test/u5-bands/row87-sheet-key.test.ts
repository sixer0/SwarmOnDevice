// Swarm 1.3.7 row 87 (spec F 3.4 last paragraph and F 5.1; F1, owner decision U5): core/sheet.ts `legendRows` is a thin
// wrapper over `autoKeyEntries` (row 70), and `blockKeyEntries` is the carrier compose and render put on a diagram block
// (`keyEntries`). Covers: the SA figure shape (data + sync edges, no legend) gets a two-entry key; a single-kind figure
// still gets none; corpus 12.3; legend objects and strings merged without duplicates; three line kinds give three
// entries plus the manual rows; OQ-8 cap (keyGroupRefusal) over the same entries; the built SVG prints the key.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { useStudioEnv } from "../ported/_env";
import type { StudioDiagramV1 } from "@/lib/studio/contract";
import { buildDiagramSvg } from "@/lib/studio/engine/diagram/build";
import { autoKeyEntries, keyGroupRefusal } from "@/lib/studio/engine/diagram/core/key";
import { blockKeyEntries, blockKeyRow, drawsSvgKeyRow, KEY_ROW_SEP, keyRowTextOf, legendRows } from "@/lib/studio/engine/diagram/core/sheet";
import { symbolLegendName } from "@/lib/studio/engine/symbols/sheet-fit";
import { keyLineText } from "@/lib/studio/engine/front/texts";

useStudioEnv();

type J = Record<string, any>;
const FIX = path.join(import.meta.dir, "../ported/_fixtures/tests/parity/fixtures/diagram");
const TOPOLOGY: J = JSON.parse(readFileSync(path.join(FIX, "dg_topology.json"), "utf8"));
const ID_WORDS = { keyLabel: "KETERANGAN", keyRowText: (t: string) => keyLineText(t, "ID") };
const spec = (over: J = {}): StudioDiagramV1 => ({ ...structuredClone(TOPOLOGY), ...over }) as StudioDiagramV1;
const node = (id: string, extra: J = {}, cls: J = {}) => ({ id, label: id, class: cls, ...extra });
const edge = (from: string, to: string, kind: string) => ({ from, to, kind, label: `${from}-${to}` });
const withKinds = (kinds: readonly string[]): J[] => TOPOLOGY.edges.map((e: J, i: number) => ({ ...e, kind: kinds[i % kinds.length] }));

describe("row 87: SA figure shape (data + sync edges, no legend)", () => {
  const sa = { nodes: [node("a"), node("b"), node("c")], edges: [edge("a", "b", "data"), edge("b", "c", "sync")], legend: [] };
  test("legendRows gives the two default entries; the key is drawn in the SVG and is the block key row", () => {
    expect(legendRows(sa)).toEqual(["aliran data", "sinkronisasi"]);
    expect(drawsSvgKeyRow(sa)).toBe(true);
    expect(keyRowTextOf(sa)).toBe(`aliran data${KEY_ROW_SEP}sinkronisasi`);
    expect(blockKeyRow(sa)).toEqual({ text: `aliran data${KEY_ROW_SEP}sinkronisasi`, source: "legend", authoredSuperseded: false });
  });
  test("blockKeyEntries carries symbol, sample and label only, in the legendRows order", () => {
    const es = blockKeyEntries(sa);
    expect(es).toEqual([
      { symbol: "data", sample: { kind: "line", edgeKind: "data" }, label: "aliran data" },
      { symbol: "sync", sample: { kind: "line", edgeKind: "sync" }, label: "sinkronisasi" },
    ]);
    expect(es.map((e) => e.label)).toEqual(legendRows(sa));
    expect(blockKeyEntries(sa, { lang: "EN" }).map((e) => e.label)).toEqual(["data flow", "synchronisation"]);
  });
  test("C87-1: an authored block keyRow stays the key of a figure whose key would be only default line/box rows", () => {
    const sentence = "garis penuh = data kamera; garis titik = sinkronisasi waktu";
    expect(blockKeyRow(sa, sentence)).toEqual({ text: sentence, source: "authored", authoredSuperseded: false });
    expect(blockKeyEntries(sa, { authored: sentence })).toEqual([]);
    // With author legend text, a symbol or a printed mark, the spec's rows are the key (row 45 rule unchanged).
    const withLegend = { ...sa, legend: ["catatan"] };
    expect(blockKeyRow(withLegend, sentence)).toMatchObject({ source: "legend", authoredSuperseded: true });
    expect(blockKeyEntries(withLegend, { authored: sentence }).length).toBe(3);
    const withSymbol = { ...sa, nodes: [...sa.nodes, node("bat", { symbol: "iec:battery" })] };
    expect(blockKeyRow(withSymbol, sentence).source).toBe("legend");
  });
  test("the built SVG prints the automatic key (KETERANGAN line with both labels)", () => {
    const s = spec({ legend: [], edges: withKinds(["data", "sync"]), apparatus: "figure" });
    const r = buildDiagramSvg(s, { release: false, ...ID_WORDS }) as J;
    expect(r.svg).toContain("aliran data");
    expect(r.svg).toContain("sinkronisasi");
    expect(r.report.furniture?.bands?.key?.lines).toBeGreaterThanOrEqual(1);
  });
});

describe("row 87: no key for one meaning (spec F 3.3, 1.3.6 behaviour kept)", () => {
  test("all edges data, no legend, no symbol: no rows, no SVG key, empty block row and entries", () => {
    const one = { nodes: [node("a"), node("b")], edges: [edge("a", "b", "data"), edge("b", "a", "data")], legend: [] };
    expect(legendRows(one)).toEqual([]);
    expect(drawsSvgKeyRow(one)).toBe(false);
    expect(blockKeyRow(one)).toEqual({ text: "", source: "none", authoredSuperseded: false });
    expect(blockKeyEntries(one)).toEqual([]);
  });
  test("the authored block keyRow is still the key when the spec yields none", () => {
    const one = { nodes: [node("a")], edges: [edge("a", "a", "data")] };
    expect(blockKeyRow(one, "garis penuh = data")).toEqual({ text: "garis penuh = data", source: "authored", authoredSuperseded: false });
  });
});

describe("row 87: corpus 12.3 (Riser Sistem Keamanan)", () => {
  const s = {
    nodes: ["camp", "camb", "pids", "door", "fsw", "pidc", "acc", "ups", "vms", "nvr", "wall", "ops"].map((id) => node(id)).concat([node("core", {}, { accent: true })]),
    edges: ["data", "data", "control", "control", "data", "control", "control", "sync", "data", "data", "data", "data"].map((k, i) => edge(`a${i}`, `b${i}`, k)),
    legend: [
      { symbol: "data", label: "video dan data IP" },
      { symbol: "control", label: "sinyal alarm dan kendali" },
      { symbol: "sync", label: "catu daya" },
    ],
  };
  test("three author labels plus the accent subject; object legend items print their label", () => {
    expect(legendRows(s)).toEqual(["video dan data IP", "sinyal alarm dan kendali", "catu daya", "subjek utama"]);
    expect(keyRowTextOf(s)).not.toContain("[object Object]");
    expect(blockKeyEntries(s).map((e) => [e.symbol, e.sample.kind])).toEqual([
      ["data", "line"],
      ["control", "line"],
      ["sync", "line"],
      ["accent-box", "box"],
    ]);
  });
});

describe("row 87: merge with legend[] in both forms", () => {
  test("three line kinds give three entries plus the manual rows (blueprint validation)", () => {
    const s = { edges: [edge("a", "b", "data"), edge("b", "c", "control"), edge("c", "a", "sync")], legend: ["catatan pemasangan", "skala tidak tetap"] };
    expect(legendRows(s)).toEqual(["aliran data", "kendali", "sinkronisasi", "catatan pemasangan", "skala tidak tetap"]);
    expect(blockKeyEntries(s).filter((e) => e.sample.kind === "line").length).toBe(3);
  });
  test("objects and strings naming the same meanings: author labels win, repeats collapse, nothing dropped", () => {
    const s = {
      edges: [edge("a", "b", "data"), edge("b", "c", "sync")],
      legend: [
        { symbol: "data", label: "video" },
        "sync = catu daya",
        "sync = catu daya",
        { symbol: "data", label: "video" },
        { symbol: "future", label: "rencana tahap 2" },
        "catatan",
      ],
    };
    const rows = legendRows(s);
    expect(rows).toEqual(["video", "sync = catu daya", "rencana tahap 2", "catatan"]);
    expect(new Set(rows).size).toBe(rows.length);
    expect(blockKeyEntries(s).map((e) => e.sample.kind)).toEqual(["line", "line", "none", "none"]);
  });
  test("a legacy string row naming an edge kind keeps its 1.3.6 text and takes the sample", () => {
    const s = { edges: [edge("a", "b", "data"), edge("b", "c", "control")], legend: ["data = video IP", "control = alarm"] };
    expect(legendRows(s)).toEqual(["data = video IP", "control = alarm"]);
    expect(keyRowTextOf(s, (r) => keyLineText(r, "ID"))).toBe(`${keyLineText("data = video IP", "ID")}${KEY_ROW_SEP}${keyLineText("control = alarm", "ID")}`);
  });
  test("node symbol rows are worded as in row 124 and not repeated when a string names them", () => {
    const info = symbolLegendName("iec:battery")!;
    const own = `iec:battery = ${info.name} (${info.standard})`;
    expect(legendRows({ nodes: [node("b", { symbol: "iec:battery" })] })).toEqual([own]);
    expect(legendRows({ nodes: [node("b", { symbol: "iec:battery" })], legend: ["iec:battery = baterai cadangan"] })).toEqual(["iec:battery = baterai cadangan"]);
  });
});

describe("row 87: OQ-8 group cap over the same entries (key.ts keyGroupRefusal)", () => {
  const sec = ["sec:camera", "sec:ptz", "sec:pir", "sec:fence", "sec:reader", "sec:barrier", "sec:mast"];
  const iec = ["iec:breaker", "iec:disconnector", "iec:contactor", "iec:switch", "iec:changeover", "iec:fuse", "iec:generator", "iec:motor"];
  test("7 symbols: 7 rows and entries, not refused", () => {
    const s = { nodes: sec.map((id, i) => node(`n${i}`, { symbol: id })) };
    expect(legendRows(s).length).toBe(7);
    expect(blockKeyEntries(s).length).toBe(7);
    expect(keyGroupRefusal(autoKeyEntries(s))).toBeNull();
  });
  test("8 symbols in one group: refused with DATUM-33-pita entries details", () => {
    const s = { nodes: iec.map((id, i) => node(`n${i}`, { symbol: id })) };
    expect(blockKeyEntries(s).length).toBe(8);
    expect(keyGroupRefusal(autoKeyEntries(s))).toMatchObject({ checkId: "DATUM-33-pita", group: "symbols", reason: "entries", limit: 7, measured: 8 });
  });
});
