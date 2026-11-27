# Diagram flow: flowcharts, swimlanes and BPMN in Studio

Use this for any flowchart, cross-functional (swimlane) flow, BPMN process or business flow that goes into a
Studio document. Studio draws the figure from a diagram spec; there is no canvas to drag shapes on. Field
names, allowed values and defaults are not repeated here: read the two Studio resources before your first
spec and use their names exactly.

- studio://skema/diagram: the block, families, every shape token, node and edge basics, the working norms.
- studio://skema/diagram-visio: the three shape sets, the container fields and the connector fields with their
  values and defaults. An absent field draws exactly as before; an explicit default draws the same as absent.
- studio://skema/diagram-kinds: the fields of the seven kinds added in 1.3.8 (section 1), on their own guide page.

The diagram engine is part of DATUM Studio: it runs inside the Studio host, so the host must be running and
connected. There is no separate diagram engine, app or canvas to start. Two tools work on a figure:
studio_figure_preview checks it and studio_figure_revise changes part of it; the document tools of section 6 save
it. The resources above are listed only while studio_figure_preview is in your session. Swarm lists every
Studio tool with the datum-studio prefix. If neither figure tool is in your session, Studio is not available to
you: tell the person; do not start Studio or reach it another way.

Choosing the kind of drawing, line meanings, label grammar, values and their marks, and review gates are in the
skill gsp-diagram-standard, which ships with Swarm; load it too for any technical drawing. This skill covers
flows, swimlanes and BPMN in Studio and does not repeat it. Sections 9 and 10 add the process rules that skill
does not hold.

## 1. Pick a shape set and a family
- Basic flowchart (basic-flowchart): family flow with direction "LR" or "TB" (set it on every new flow, section 8;
  LR for a short chain of 3 steps at 128 mm or 4 at 166 mm, as Studio refuses more (DATUM-37-rank), TB above that,
  and a sequence reads downwards), or graph with class.col
  and class.row when you place nodes yourself or need bend points. The resource maps each
  Visio shape (start/end, process, decision, subprocess, document, data, page references, preparation, database)
  to its token.
- Cross-functional (cross-functional): family swimlane. Each node's class.lane names its lane; lanes appear in
  the order the nodes first use them, so moving a lane = reordering nodes. Phases and lane_orientation: section 2.
- BPMN basic (bpmn-basic): family flow or swimlane; pools for participants (section 2).
- Not a flow: seven kinds have their fields in studio://skema/diagram-kinds, and the drawing standard named above
  chooses among them. sld: single-line diagram (rails, parallel branches, interlocks). sequence: messages between
  lifelines, with fragments. gatetree: AND/OR attack or fault tree, root on top. rack: rack elevation with units.
  relmatrix: dense relations (more than 2 edges per node). timeline: events or a schedule on a time axis (a plain
  data Gantt is the chart W-07). scaleplan: a true-scale plan or simple map (no curves, no underlay).
- Sequence message numbers (01, 02 ...) are off by default: set number_messages true only when the person asks
  for them or the source numbers its messages.
- One notation per figure (DATUM-35): flowchart (ISO 5807) shapes or BPMN shapes, never both. box, circle,
  cylinder and annotation work in either; diamond is a decision in both.
- predefined is the flowchart "Subprocess" (side bars); subprocess is the BPMN collapsed sub-process with [+].
  Do not swap them.
- event_type (message or timer) is only for the three event shapes (P1-event_type).
- Event and gateway labels sit below the shape (beside the circle when a top-to-bottom flow leaves it
  downward); every other label sits inside its shape. Keep node labels short: about 4 words and 28 characters
  is the house target; Studio fits about 40 characters (detail in sub, about 32).

## 2. Containers: lanes, phases, pools, groups
- phases: spec phases plus class.phase on every node. pools: spec pools plus class.pool on every node. All nodes
  or none, every id known (P1-containers). A lane inside a pool is optional; a lane name may repeat across pools.
- lane_orientation "vertical" turns lanes into columns with headers on top.
- Width: at 166 mm three lanes or three phases fit; at 128 mm keep to two, or the figure is refused (DATUM-37).
  A horizontal pool figure holds two node columns at 166 mm and one at 128 mm. For a wider process use
  lane_orientation "vertical" with the pools, fewer columns, or split it into two diagrams. Above about 15 tasks
  (or 6 lanes, where a layout holds that many), split the process even when it fits.
- A BPMN group is a zone with style "group". In a swimlane a group reaches into the neighbouring lane unless
  its nodes sit in the first or last lane: put grouped nodes in an outer lane.

## 3. Connectors
Every edge has from, to, kind and label (DATUM-24). kind sets the colour and the default line and head; the
style fields below change one thing each. Line styles (kind + dash + weight) are budgeted (DATUM-25L).
- Route style: route replaces the default router with a straight or a curved line. Straight and curved lines
  never detour: a line through another node is a defect, so move the nodes or use via. Curved lines take no via.
  Leave route unset for the default right-angle lines. Use a straight or curved line only for a short link that
  needs it.
- Glue: from_side / to_side pin an end to one side; from_slot / to_slot (a fraction along that side) need the
  side (P1-edge-style). Two ends on one side closer than 1.5 mm are GEOM_ENTRY_COLLISION. No explicit side on a
  bus node.
- Bend points: via is a list of lattice points {col, row}, at most 8 (P1-via). Graph and swimlane take via; a flow
  takes it only without direction, and a flow with direction refuses it (P3-via-family) and its preview has no
  figure.lattice. For bend points together with the section 8 fixes use graph or swimlane. Take them from
  structuredContent.figure.lattice of the preview (cell size col_mm / row_mm, sheet size cols / rows, each node's
  [col0, row0, col1, row1]) for the same template width:
  the lattice is centred per width, so a via chosen at 128 mm can land elsewhere at 166 mm. The lattice is the
  first layout; when the preview reports AUTO_FIT, preview again and re-check. Put via points in the free gap
  between node boxes. A point outside the sheet is refused BY_CONSTRUCTION_FAILED with checkId P1-via.
- Arrowheads: arrow_start / arrow_end set the head type at each end, arrow_start_size / arrow_end_size its
  size. A start size needs arrow_start, and no size goes on a "none" head (P1-edge-style). In a process figure,
  a head at both ends belongs to the BPMN message flow recipe only; a two-way relation is two labelled one-way
  edges.
- Line: dash and weight.
- Label position: label_at fixes the label at a point along the line (the values are in the resource). A fixed
  label that collides is reported, never moved. Without label_at Studio places the label. Edge labels stay short (about 20
  characters). A one-lattice gap with a lane rule across it cannot hold a label: Studio draws a leader
  (LABEL_LEADER, a defect). Widen the gap (nodes further apart, another column or row) or shorten the label.
- Jumps: crossings are defects (GEOM_EDGE_CROSS); rearrange nodes first. jumps "off" (spec level) draws a
  crossing without the hop arc; curved and diagonal lines never get hops.
- Decisions: enter a diamond or gateway from the top and leave by its vertices; it needs an exit and every exit
  has a label (P3-diamond-exits). Two entries on one side of a flat diamond stay on its slant.

## 4. BPMN recipes
- Sequence flow: kind "data".
- Message flow between pools: kind "control" with arrow_start "circle" and arrow_end "open". A sequence flow
  that leaves its pool gets the notice POOL_FLOW_CROSSES: make it a message flow.
- Association (annotation, data object, data store): kind "sync" with arrow_end "none".
- Long return path: Studio has no BPMN link event. Use a short via in a swimlane or split the figure. In a
  flowchart, use a pair of circle on-page references with the same label.

## 5. Examples (each validates and renders with 0 defects at 128 and 166 mm)
The examples leave labels_verified out (section 6). The source text has no SUMBER prefix: Studio prints that
label itself, so a prefix in the text is printed twice.
Flowchart with a decision:
```json
{"type":"diagram","caption":{"text":"Permohonan diperiksa sebelum diproses."},"source":{"text":"contoh sintetis."},"spec":{"family":"flow","direction":"LR","nodes":[{"id":"a","label":"Mulai","shape":"stadium","class":{}},{"id":"b","label":"Lengkap?","shape":"diamond","class":{}},{"id":"c","label":"Proses","class":{}},{"id":"d","label":"Tolak","shape":"stadium","class":{}}],"edges":[{"from":"a","to":"b","kind":"data","label":"masuk"},{"from":"b","to":"c","kind":"data","label":"ya"},{"from":"b","to":"d","kind":"data","label":"tidak"}]}}
```
Cross-functional flow with two phases:
```json
{"type":"diagram","caption":{"text":"Pengajuan berpindah dari pemohon ke petugas dalam dua fase."},"source":{"text":"contoh sintetis."},"spec":{"family":"swimlane","phases":[{"id":"f1","label":"Ajukan"},{"id":"f2","label":"Periksa"}],"nodes":[{"id":"a","label":"Isi formulir","class":{"lane":"Pemohon","phase":"f1"}},{"id":"b","label":"Periksa berkas","class":{"lane":"Petugas","phase":"f2"}}],"edges":[{"from":"a","to":"b","kind":"control","label":"kirim"}]}}
```
BPMN collaboration, two vertical pools with a message flow:
```json
{"type":"diagram","caption":{"text":"Pemohon mengirim berkas dan petugas menerimanya."},"source":{"text":"contoh sintetis."},"spec":{"family":"swimlane","lane_orientation":"vertical","pools":[{"id":"p1","label":"Pemohon"},{"id":"p2","label":"Kantor"}],"nodes":[{"id":"s","label":"Mulai","shape":"event_start","class":{"pool":"p1"}},{"id":"t","label":"Kirim berkas","shape":"task","class":{"pool":"p1"}},{"id":"r","label":"Terima berkas","shape":"task","class":{"pool":"p2"}}],"edges":[{"from":"s","to":"t","kind":"data","label":"ke"},{"from":"t","to":"r","kind":"control","label":"berkas","arrow_start":"circle","arrow_end":"open"}]}}
```
Connector styling on a graph (glue, bend point, heads, dash, fixed label):
```json
{"type":"diagram","caption":{"text":"Konektor diatur sisi, titik belok, kepala dan posisi label."},"source":{"text":"contoh sintetis."},"spec":{"family":"graph","nodes":[{"id":"a","label":"Langkah A","class":{"col":0,"row":0}},{"id":"b","label":"Langkah B","class":{"col":2,"row":0}},{"id":"c","label":"Langkah C","class":{"col":0,"row":2}},{"id":"d","label":"Langkah D","class":{"col":2,"row":2}}],"edges":[{"from":"a","to":"b","kind":"control","label":"putar","from_side":"bottom","to_side":"bottom","via":[{"col":6,"row":8}]},{"from":"a","to":"c","kind":"data","label":"awal","label_at":"start","dash":"dashed"},{"from":"b","to":"d","kind":"data","label":"kepala","arrow_start":"diamond","arrow_end_size":"l"}]}}
```

## 6. Save, revise, check
- The same block goes into studio_chapter_submit, studio_write (a diagram block), studio_edit (append) and
  studio_chapter_import_markdown (a diagram fence); every field above is kept. studio_write and studio_edit take
  its spec, caption and source wrapped in one diagram key: {"diagram": {"spec": ..., "caption": ..., "source": ...}}.
- studio_figure_revise merges spec keys, but arrays (nodes, edges, phases, pools, via) replace whole: send the
  full list. A style-only change gives no FIGURE_GRAPH_DELTA; after any other change read it.
- Never send labels_verified true: Studio refuses it from an agent (LABELS_VERIFIED_PERSON_ONLY). Leave the
  field out or send false. Once a person has checked the figure, send labels_verified false with every spec
  change: a change that leaves the field out keeps the stored true and is refused. The preview then lists
  P1-labels_verified as a notice, not a defect, and the figure stays a draft. Check every label against the
  source yourself; when the labels need a person's check, ask for it through Mission Control, where the person
  raises the flag. Section 11.4 of the drawing standard named above gives the exact request: a decision with the
  options approve and decline and this one-line context:
  labels_verified row=<row id> document=<document id> revision=<n> figures=<pid>,<pid>
- Gate: studio_figure_preview inline; figure.defects must be empty (notices such as AUTO_FIT, LABEL_MOVED or
  POOL_FLOW_CROSSES are information). Then render with studio_render and look at the PNG: every arrowhead
  reaches its node, labels are clear of lines and outlines. The figure is done only after both.

## 7. Fix a refusal or defect
- SCHEMA_INVALID: unknown field or value; the hint names the right field. Check the resource spelling.
- DATUM-35: two notations mixed. Use only flowchart shapes or only BPMN shapes (plus the shared ones).
- DATUM-25L: too many line styles. Reuse kind, dash and weight combinations.
- P1-edge-style: slot without side, size without head type, curved with via, explicit side on a bus.
- P1-via: malformed point, more than 8, or outside the sheet. Re-read figure.lattice.
- P3-via-family: via in a family that places lines itself, or in a flow with direction. Use graph or swimlane, or
  drop via. Removing direction instead puts the flow back on the frozen legacy layout (section 8).
- P1-containers: phases, pools or lane_orientation outside swimlane, a duplicate or unknown id, or a node
  without class.phase / class.pool while the others have one.
- P1-event_type: event_type on a shape that is not an event.
- P3-diamond-exits: a decision or gateway without an exit. Add its exits, each with a label.
- DATUM-37 (FIGURE_OVER_CAPACITY): too wide. Fewer lanes, phases or columns, vertical pools, or two diagrams.
- GEOM_* defects (GEOM_LABEL_COLLISION, GEOM_EDGE_NODE, GEOM_ARROW_TANGENT, GEOM_STUB_SEGMENT ...): the
  message names the node or label; move nodes, change a side, shorten a label, or drop label_at.
- GEOM_EDGE_ALONG, GEOM_EDGE_HEADER, GEOM_EDGE_DOUBLE_BACK: the 1.2.9 connector checks, in every family; see
  section 8.
- LABEL_LEADER: the label had no room on its line; widen the gap or shorten the label.
- POOL_FLOW_CROSSES (notice): a sequence flow leaves its pool; use a message flow.

## 8. What 1.2.8 and 1.2.9 changed, and the legacy flow
- 1.2.8 added the Visio-minimum set described in sections 1 to 4: the three shape sets, containers, glue, bend
  points, arrowheads at both ends, dash, weight, label position and line jumps.
- Legacy flow: a flow without direction. Its layout is frozen at the 1.2.5 drawing so that stored documents never
  change, and the 1.2.9 drawing fixes below do not reach it. Parallel branches in a legacy flow are drawn one after
  another in one column and the preview reports FLOW_SERIALISED.
- Opting in: set direction "TB" or "LR" on the flow. The flow is then ranked by its edges and gets every 1.2.9
  fix, but it takes no via. Adding direction to a stored flow can move its nodes: preview it again and look at the
  PNG. Graph and swimlane are never legacy: they get every fix and take via.
- 1.2.9 drawing fixes (every figure except a legacy flow): after a turn a connector enters a box head-on, at a
  right angle to its side; zone frames keep clear of node outlines where there is room; a provenance mark such as
  TERUKUR sits beside its circle and moves aside when a connector enters from its side (small or tagged circles
  keep the old place); connector paths carry no zero-length points; a short label is not cut by a dashed line on
  first render.
- 1.2.9 connector checks, in every family including legacy flows. Each one fails FIGURE_FIT and the preview lists
  it as a defect. A stored document with one of them fails FIGURE_FIT when it is rendered again, until the figure
  is fixed.
  - GEOM_EDGE_ALONG: a connector runs along the outline of another node. Move that node or change a side.
  - GEOM_EDGE_HEADER: a connector crosses or touches the header text of a pool, lane, phase or group. Move the
    node or the bend point.
  - GEOM_EDGE_DOUBLE_BACK: a route turns back on itself, usually a via held at the figure edge. Move the via
    inward.
- Charts, not diagram blocks: the flowchart chart G-04 draws BPMN events as circles; a G-04 chart with a BPMN event
  or gateway and no direction is ranked as if direction were "TB"; arrowheads that meet at one event or gateway are
  spread or merged so they never read as one doubled head.

## 9. Process rules the preview does not check
Studio checks the drawing. These rules are about the process itself; check them yourself before the preview.
- Size: aim for at most 18 nodes at 128 mm, as the drawing standard does. The schema refuses more than 24 nodes
  or 48 edges (SCHEMA_INVALID); split well before that (section 10).
- Ends: one start per pool, at least one end, and every path reaches an end. A path that stops in a task is a
  dead path.
- Decisions: each exit label carries the condition words of the source. More than two conditions on one decision
  become a decision table (a table block under the figure), not a chain of diamonds.
- Structure first: sketch the process as nested blocks (sequence, choice, parallel branches, loop), each with one
  way in and one way out, before you write nodes. Dead paths and loose ends show up in the sketch.
- Step numbers: carry the source's step number in each task's tag. The figure and the text use the same numbers
  from the same version of the source.
- Lanes and pools: one lane per role, not per person; the checker and the approver sit in separate lanes; one
  pool per organisation.
- Main path: the happy path runs straight in one row or column and exceptions branch to the side. At most about
  one edge in ten runs against the main direction; a long return follows section 4.
- Arrows and labels: every flow edge has an arrowhead (an association has none). A task label starts with a verb
  ("Periksa berkas"). Labels carry no ellipsis, no underscore, no file name and no machine id.

## 10. When the process is too big for one figure
- Measure before choosing a form: count the nodes, the edges per node, the nodes per row or column and the text
  strings. Then climb one step per round: filter (drop what the question does not need, move attributes to a
  table), aggregate, split, overlay, table. Preview after each change; after 3 repair rounds on one step, climb
  to the next.
- Split by sub-process at the smallest cut, and pair the halves with offpage references (ref on both ends). A
  capacity refusal can carry details.split, a two-part skeleton with its offpage pair.
- Overlay: when one structure carries two kinds of relation, draw each as its own graph figure with the same node
  positions: the same class.col and class.row for each node in every figure. At most 2 layers show on one figure;
  a third becomes its own figure.
- Aggregate: like members become one node labelled with "× N", and a table under the figure names the members.
  N equals the number of members in that table. Do not bundle lines with a bus node beside flowchart or BPMN
  shapes (DATUM-35).
