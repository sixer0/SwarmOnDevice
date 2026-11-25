/**
 * JSON Schema 2020-12 `studio.diagram/v1` (01_specs.md §3.6, §3.10).
 * Bentuk = SPEC_FIELDS Garis A; aturan isi (id memuat `\d+\.\d+`, judul
 * diakhiri titik, rujukan edge ke simpul ada, tolak Mermaid DATUM-31) ditegakkan
 * `validateSpec`/`loadSpec` (I16), bukan skema.
 */
import {
  DIAGRAM_ARROW_SIZES,
  DIAGRAM_ARROW_TYPES,
  DIAGRAM_EDGE_DASHES,
  DIAGRAM_EDGE_KINDS,
  DIAGRAM_EDGE_ROUTES,
  DIAGRAM_EDGE_SIDES,
  DIAGRAM_EDGE_WEIGHTS,
  DIAGRAM_EVENT_TYPES,
  DIAGRAM_FAMILIES,
  DIAGRAM_JUMPS,
  DIAGRAM_LABEL_AT,
  DIAGRAM_LANE_ORIENTATIONS,
  DIAGRAM_SHAPES,
  DIAGRAM_ZONE_STYLES,
  PROVENANCE_MARKS,
} from "../enums";
import { PID_PATTERN } from "../env";
import { JSON_SCHEMA_DIALECT, STUDIO_SCHEMA_URL_BASE } from "./common.schema";
import { FIGURE_BOUNDS as B } from "./figure-bounds";

export const DIAGRAM_SCHEMA_ID = `${STUDIO_SCHEMA_URL_BASE}/studio.diagram/v1.json`;

const str = { type: "string", minLength: 1, maxLength: B.diagramText.label } as const;
// SEC-FIX2 (D-506): setiap larik berbatas (`FIGURE_BOUNDS`, uji secfix2-schema-walk); biaya mesin super-linear.
const strList = (max: number) => ({ type: "array", maxItems: max, items: { type: "string", maxLength: B.diagramText.item } }) as const;
// Swarm 1.2.8 row 52 (VIS-0a, F-VISIO 01f §2.1, register N8-247, N8-250, N8-253): swimlane phases and pools,
// `[{ id, label }]`; ids are named by `class.phase` / `class.pool` (checked by the engine, `P1-containers`).
const containerList = (max: number) =>
  ({
    type: "array",
    minItems: 1,
    maxItems: max,
    items: {
      type: "object",
      properties: { id: { type: "string", minLength: 1, maxLength: 64 }, label: str },
      required: ["id", "label"],
      additionalProperties: false,
    },
  }) as const;
/**
 * Swarm 1.3.7 row 31 (SF 4, F2; register 1.6 "Legend form"): one key entry is either a plain string (1.3.6 and
 * earlier, unchanged) or `{ symbol, label }` (the corpus form: `symbol` names the sample, an edge kind such as
 * `data` or a mark/symbol id; `label` is the printed meaning). Both strings bounded (SEC-FIX2 schema walk).
 * Readers that need the printed text use `diagramLegendText` (contract/types/diagram.ts).
 */
const legendItem = {
  oneOf: [
    { type: "string", maxLength: B.diagramText.item },
    {
      type: "object",
      properties: {
        symbol: { type: "string", minLength: 1, maxLength: B.diagramLegendSymbol },
        label: { type: "string", minLength: 1, maxLength: B.diagramText.label },
      },
      required: ["symbol", "label"],
      additionalProperties: false,
    },
  ],
} as const;
/**
 * Swarm 1.3.7 row 31 (SF 11, F9; OQ-6, OQ-7 defaults accepted by U7): framed A3/A1 sheet, standalone export only
 * (a document render ignores it with the notice SHEET_IN_DOCUMENT, rows 73/90/99). `titleBlock.judul` is a noun
 * phrase of at most 25 characters (manual p.102, ISO 7200); `register` is the data of the register panel (F9c), the
 * agent copies the rows from the document's register and names it in `source`.
 */
const sheetText = (max: number) => ({ type: "string", minLength: 1, maxLength: max }) as const;
const sheet = {
  type: "object",
  properties: {
    size: { enum: ["A3", "A1"] },
    titleBlock: {
      type: "object",
      properties: {
        judul: sheetText(B.sheetTitleBlock.judul),
        nomor: sheetText(B.sheetTitleBlock.field),
        revisi: sheetText(B.sheetTitleBlock.field),
        tanggal: sheetText(B.sheetTitleBlock.field),
        skala: sheetText(B.sheetTitleBlock.field),
        pembuat: sheetText(B.sheetTitleBlock.field),
        pemeriksa: sheetText(B.sheetTitleBlock.field),
        klasifikasi: sheetText(B.sheetTitleBlock.field),
        // Swarm 1.3.8 row 54b (DIAG 3.3 rule 1, register N-37..N-39, K-31): approver, document status, parent document.
        // Appended at the end, so the earlier keys keep their order in a refusal's list; printed by row 107.
        penyetuju: sheetText(B.sheetTitleBlock.field),
        status: sheetText(B.sheetTitleBlock.field),
        induk: sheetText(B.sheetTitleBlock.field),
      },
      additionalProperties: false,
    },
    register: {
      type: "object",
      properties: {
        columns: { type: "array", minItems: 1, maxItems: B.sheetRegister.columns, items: sheetText(B.sheetRegister.cell) },
        rows: {
          type: "array",
          minItems: 1,
          maxItems: B.sheetRegister.rows,
          items: { type: "array", minItems: 1, maxItems: B.sheetRegister.columns, items: { type: "string", maxLength: B.sheetRegister.cell } },
        },
        source: sheetText(B.diagramText.source),
      },
      required: ["columns", "rows", "source"],
      additionalProperties: false,
    },
  },
  required: ["size"],
  additionalProperties: false,
} as const;
const side = { enum: [...DIAGRAM_EDGE_SIDES] } as const;
// Glue point along a side (fraction of its length, 0 and 1 excluded); needs an explicit side (engine, P1-edge-style).
const slot = { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 1 } as const;
const arrow = { enum: [...DIAGRAM_ARROW_TYPES] } as const;
const arrowSize = { enum: [...DIAGRAM_ARROW_SIZES] } as const;
/**
 * Swarm 1.3.3 row 26 (ST-4; register 03 §6): the pair key of an off-page connector, equal on both ends of the pair.
 * Anchored and bounded (1..32 characters), so it needs no `maxLength`.
 */
/** @internal test seam */
export const DIAGRAM_REF_KEY_PATTERN = "^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$";

/*
 * Swarm 1.3.8 row 54b (H138-04 F11; F11-A 3.1/4.1/5.1, F11-B 3.1.2-3.4.1): building blocks of the seven kinds' fields.
 * Every array is bounded (SEC-FIX2 schema walk). Shape only: which family may carry a field, the time form of each
 * axis kind and every cross-field rule are spec checks (row 54c), so the schema refusal stays a shape message.
 */
const nodeId = { type: "string", minLength: 1, maxLength: 64 } as const;
/** Message number in a sequence (1-based, the printed number); messages are edges, so at most `diagramEdges`. */
const messageNo = { type: "integer", minimum: 1, maximum: B.diagramEdges } as const;
const guard = { type: "string", minLength: 1, maxLength: B.diagramGuard } as const;
/** A time value `T`: "YYYY-MM-DD" / "YYYY-MM-DDTHH:MM" (absolute axis) or a number (relative axis), P1-timeline. */
const timeValue = { type: ["string", "number"], maxLength: B.diagramTimeText } as const;
const metre = { type: "number", minimum: 0, maximum: 100000 } as const;
const metrePair = { type: "array", minItems: 2, maxItems: 2, items: metre } as const;
/** sld: interlock between two switching devices (F11-A 3.1). */
const interlocks = {
  type: "array",
  maxItems: B.diagramInterlocks,
  items: {
    type: "object",
    properties: {
      between: { type: "array", minItems: 2, maxItems: 2, items: nodeId },
      // Interlock label at most 24 characters (F11-A 3.1).
      label: { type: "string", minLength: 1, maxLength: 24 },
    },
    required: ["between"],
    additionalProperties: false,
  },
} as const;
/** sequence: combined fragments over message numbers `first..last`; `splits` are operand separators (alt, par). */
const fragments = {
  type: "array",
  maxItems: B.diagramFragments,
  items: {
    type: "object",
    properties: {
      op: { enum: ["alt", "opt", "loop", "par"] },
      first: messageNo,
      last: messageNo,
      guard,
      splits: {
        type: "array",
        maxItems: B.diagramFragmentSplits,
        items: {
          type: "object",
          properties: { at: messageNo, guard },
          required: ["at"],
          additionalProperties: false,
        },
      },
    },
    required: ["op", "first", "last"],
    additionalProperties: false,
  },
} as const;
/** relmatrix: one cell per (row, col) node pair; 625 = node bound squared (F11-B 3.2.1). */
const cells = {
  type: "array",
  maxItems: B.diagramMatrixCells,
  items: {
    type: "object",
    properties: {
      row: nodeId,
      col: nodeId,
      value: { type: ["integer", "string"], minimum: 0, maximum: 999, maxLength: 3 },
      mark: { enum: ["full", "half", "dot", "forbidden"] },
    },
    required: ["row", "col"],
    additionalProperties: false,
  },
} as const;
/** timeline: the one time axis (F11-B 3.3.1); zone (absolute) or unit + origin (relative) checked by P1-timeline. */
const timeAxis = {
  type: "object",
  properties: {
    kind: { enum: ["absolute", "relative"] },
    start: timeValue,
    end: timeValue,
    zone: { type: "string", minLength: 1, maxLength: 16 },
    unit: { enum: ["minute", "hour", "day", "week", "month"] },
    origin: { type: "string", minLength: 1, maxLength: 48 },
  },
  required: ["kind", "start", "end"],
  additionalProperties: false,
} as const;

export const diagramSchema = {
  $schema: JSON_SCHEMA_DIALECT,
  $id: DIAGRAM_SCHEMA_ID,
  title: "studio.diagram/v1",
  type: "object",
  properties: {
    $schema: { const: "studio.diagram/v1" },
    family: { enum: [...DIAGRAM_FAMILIES] },
    id: { type: "string", minLength: 1, maxLength: 64 },
    title: str,
    classification: { type: "string", minLength: 1, maxLength: 64 },
    // D-245 H1: lebar sah = turunan kertas (A4 128/166); keanggotaan ditegakkan mesin diagram (P1-width_mm).
    width_mm: { type: "number", exclusiveMinimum: 0 },
    apparatus: { enum: ["page", "figure"] },
    labels_verified: { type: "boolean" },
    sources: { type: "array", minItems: 1, maxItems: B.diagramSources, items: { type: "string", minLength: 1, maxLength: B.diagramText.source } },
    source: { type: "string", maxLength: B.diagramText.source },
    nodes: {
      type: "array",
      minItems: 1,
      maxItems: B.diagramNodes,
      items: {
        type: "object",
        properties: {
          id: { type: "string", minLength: 1, maxLength: 64 },
          label: str,
          sub: { type: "string", maxLength: B.diagramText.label },
          shape: { enum: [...DIAGRAM_SHAPES] },
          mark: { enum: [...PROVENANCE_MARKS] },
          tag: { type: "string", maxLength: 64 },
          u: { type: "number", minimum: 0 },
          external: { type: "boolean" },
          // Swarm patch (row 124b, CP-45; Table 10.1, SM-01/03/04 ID p.63, 66): library symbol id
          // (e.g. "iec:battery"); additive, optional; known-id and one-dialect rules are the engine's.
          symbol: { type: "string", minLength: 1, maxLength: 64 },
          class: {
            type: "object",
            properties: {
              tier: { type: "integer", minimum: 0 },
              lane: { type: ["integer", "string"], maxLength: 64 },
              col: { type: "integer", minimum: 0 },
              row: { type: "integer", minimum: 0 },
              accent: { type: "boolean" },
              secondary: { type: "boolean" },
              external: { type: "boolean" },
              // Swarm 1.2.8 row 52 (VIS-0a, N8-248, N8-251): the phase / pool id this node sits in (swimlane family).
              phase: { type: "string", minLength: 1, maxLength: 64 },
              pool: { type: "string", minLength: 1, maxLength: 64 },
            },
            additionalProperties: false,
          },
          // Swarm 1.2.8 row 52 (VIS-0a, N8-236): BPMN event trigger, only on event_start/_intermediate/_end
          // (engine, P1-event_type). Absent = "none".
          event_type: { enum: [...DIAGRAM_EVENT_TYPES] },
          // Swarm 1.3.3 row 26 (ST-4; register 03 §6): where an off-page connector continues. `figure` = the block id
          // (`id`, a pid) of the diagram block that holds the other end, never a printed number: the engine prints
          // the label from the real figure number at document render. `key` = the pair key, equal on both ends.
          // Shape only here; "only on shape offpage" and the pair rule (OFFPAGE_UNPAIRED) are the engine's (row 50).
          ref: {
            type: "object",
            properties: {
              figure: { type: "string", pattern: PID_PATTERN },
              key: { type: "string", pattern: DIAGRAM_REF_KEY_PATTERN },
            },
            required: ["figure", "key"],
            additionalProperties: false,
          },
          // Swarm 1.3.8 row 54b (F11-A 5.1, F11-B 3.1.2-3.4.1): F11 node fields, all optional; which family may use
          // them and the cross-field rules are the engine's (P1-gatetree, P1-rack, P1-relmatrix, P1-timeline,
          // P1-scaleplan, row 54c). Listed in DIAGRAM_KIND_FIELDS.node (v2/refusal-hints.ts).
          gate_type: { enum: ["and", "or"] },
          prob: { type: "number", minimum: 0, maximum: 1 },
          size: { type: "integer", minimum: 1, maximum: 60 },
          half_depth: { type: "boolean" },
          kw: { type: "number", minimum: 0, maximum: 100 },
          kg: { type: "number", minimum: 0, maximum: 2000 },
          matrix_axis: { enum: ["row", "col"] },
          at: timeValue,
          start: timeValue,
          end: timeValue,
          uncertain: { type: "boolean" },
          at_m: metrePair,
          size_m: metrePair,
        },
        required: ["id", "label", "class"],
        additionalProperties: false,
      },
    },
    edges: {
      type: "array",
      maxItems: B.diagramEdges,
      items: {
        type: "object",
        properties: {
          from: { type: "string", minLength: 1, maxLength: 64 },
          to: { type: "string", minLength: 1, maxLength: 64 },
          kind: { enum: [...DIAGRAM_EDGE_KINDS] },
          label: { type: "string", maxLength: B.diagramText.label },
          // Swarm 1.2.8 row 52 (VIS-0a, F-VISIO 01f §3.1, N8-254..N8-265): connector style. Absent = today's drawing;
          // an explicit default draws the same bytes as the absent field. Colour stays owned by `kind`.
          route: { enum: [...DIAGRAM_EDGE_ROUTES] },
          from_side: side,
          to_side: side,
          from_slot: slot,
          to_slot: slot,
          // Bend points on the layout lattice (figure.lattice of the preview); flow without direction, graph, swimlane.
          via: {
            type: "array",
            minItems: 1,
            maxItems: B.diagramVia,
            items: {
              type: "object",
              properties: { col: { type: "integer", minimum: 0 }, row: { type: "integer", minimum: 0 } },
              required: ["col", "row"],
              additionalProperties: false,
            },
          },
          arrow_start: arrow,
          arrow_end: arrow,
          arrow_start_size: arrowSize,
          arrow_end_size: arrowSize,
          dash: { enum: [...DIAGRAM_EDGE_DASHES] },
          weight: { enum: [...DIAGRAM_EDGE_WEIGHTS] },
          label_at: { enum: [...DIAGRAM_LABEL_AT] },
        },
        required: ["from", "to", "kind", "label"],
        additionalProperties: false,
      },
    },
    zones: {
      type: "array",
      maxItems: B.diagramZones,
      items: {
        type: "object",
        properties: {
          id: { type: "string", minLength: 1, maxLength: 64 },
          label: str,
          members: { type: "array", maxItems: B.zoneMembers, items: { type: "string", minLength: 1, maxLength: 64 } },
          // Swarm 1.2.8 row 52 (VIS-0a, N8-252): "group" = BPMN group (rounded, dash-dot). Absent = "zone".
          style: { enum: [...DIAGRAM_ZONE_STYLES] },
          // Swarm 1.3.8 row 54b (F11-B 3.4.1): scaleplan area `[x, y, w, h]` in metres (P1-scaleplan).
          area_m: { type: "array", minItems: 4, maxItems: 4, items: metre },
        },
        required: ["id", "label", "members"],
        additionalProperties: false,
      },
    },
    // Swarm 1.3.7 row 31 (SF 4): string or `{ symbol, label }` per entry; bound unchanged (24 entries).
    legend: { type: "array", maxItems: B.diagramLegend, items: legendItem },
    notes: strList(B.diagramNotes),
    // Swarm 1.3.3 row 26 (ST-5; register 03 §6): printed label of a tier, `tier` = a `class.tier` value in use.
    // At most one entry per node (a tier holds at least one node). Shape only here; "layered and topology only" and
    // "tier in use" are the engine's (row 56).
    tiers: {
      type: "array",
      maxItems: B.diagramNodes,
      items: {
        type: "object",
        // Swarm 1.3.7 row 31 (SF 10, F8): optional note line under the tier label (<= 32 = node `sub` limit, GD-04-13).
        properties: { tier: { type: "integer", minimum: 0 }, label: str, note: { type: "string", minLength: 1, maxLength: B.diagramTierNote } },
        required: ["tier", "label"],
        additionalProperties: false,
      },
    },
    per_row: { type: "integer", minimum: 1, maximum: 20 },
    // Swarm 1.2.6 row 45 (T-11, N-109, SEC-23): ranked flow direction, flow only (`P1-direction` in validateSpec and the
    // by-construction gate). Absent = legacy list layout. Enum only: any other value (RL, BT, "RL; x") is SCHEMA_INVALID
    // before any layout or ELK option is built.
    direction: { enum: ["TB", "LR"] },
    // Delta S03-d2 (D-89): opt-in multi-rel layout-c; aditif.
    sld: {
      type: "object",
      properties: { multiBus: { type: "boolean" } },
      additionalProperties: false,
    },
    // Swarm 1.2.8 row 52 (VIS-0a, F-VISIO 01f §2.1, §3.1; N8-249, N8-247, N8-250, N8-266): swimlane lanes as rows or
    // columns, phase and pool bands (swimlane family only, engine P1-containers), line jumps at crossings.
    lane_orientation: { enum: [...DIAGRAM_LANE_ORIENTATIONS] },
    phases: containerList(B.diagramPhases),
    pools: containerList(B.diagramPools),
    jumps: { enum: [...DIAGRAM_JUMPS] },
    // Swarm 1.3.7 row 31 (SF 11, F9): framed A3/A1 sheet, standalone export only.
    sheet,
    // Swarm 1.3.8 row 54b (F11-A 3.1, 4.1; F11-B 3.1.2-3.4.1; N-F4): F11 spec-level fields, after `sheet` so earlier
    // names keep their place in a refusal's list. Shape and bounds only; family and cross-field rules are the engine's.
    interlocks,
    number_messages: { type: "boolean" },
    fragments,
    units: { type: "integer", minimum: 1, maximum: 60 },
    rack_face: { enum: ["front", "rear"] },
    // Display sizes: v1 only (v2 keeps display sizes out, like width_mm, F11-B F8).
    u_height_mm: { type: "number", minimum: 2.4, maximum: 4.0 },
    rack_width_mm: { type: "number", minimum: 30, maximum: 100 },
    cells,
    time_axis: timeAxis,
    status_at: timeValue,
    scale_denominator: { type: "integer", minimum: 1, maximum: 1000000 },
    extent_m: { type: "array", minItems: 2, maxItems: 2, items: { type: "number", exclusiveMinimum: 0, maximum: 100000 } },
    view: { enum: ["plan", "map"] },
    north_deg: { type: "number", minimum: -180, maximum: 180 },
    north_ref: { enum: ["grid", "true"] },
    crs: { type: "string", minLength: 1, maxLength: 80 },
    grid_m: { type: "number", exclusiveMinimum: 0, maximum: 10000 },
    // INTERNAL compose (D-288): diisi `services/compose/blocks.ts`, bukan medan agen.
    // `not: {}` = selalu ditolak pada masukan agen (artefak v1, dokumen v1); spec
    // terkomposisi tidak divalidasi ulang di jalur render.
    keyRowOnPage: { not: {}, description: "INTERNAL compose: not an agent field; always rejected on agent input" },
  },
  required: ["$schema", "family", "id", "title", "classification", "width_mm", "sources", "nodes"],
  additionalProperties: false,
} as const;
