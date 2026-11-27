# Enterprise mission: one scoped mission from inventory to issue (S0-S10)

For G3 Enterprise requests with a document, design or research deliverable, and their revisions; not for G0-G2. One mission, type design, from scope to issued file; a revision extends it. There is no row cap at G3; a brief that caps the row count is wrong: report it as an issue (skill team-protocol).
Skills used with it: mission-control (calls), swarm-grading, architect-roles (inventory, SR-1 to SR-8), design-spec, gsp-diagram-standard, team-protocol, database-standard, project-glossary.

## 1. Stage S0: scope contract and inventory

request-translator writes the proposal's Scope contract: layers L1 sources, L2 external research, L3 product definition, L4 roleplay, L5 business process, L6 functions and integrations, L7 data and ERD, L8 UI with screenshots, L9 plan and specification, L10 a figure per piece of writing (both always in); each in or out, with the reason.

| inventory | symbol | count | source |
|---|---|---|---|
| sources; earlier outputs | Src; d (0/1) | | `find <folder> -type f`; `ls docs/` |
| research aspects; roleplay | r (0-3); u_RP, Sec x Rol (min 5 x 3) | | L2, L8; L4 |
| analysis layers; UI; data | a (1-5); u_UI, Sc; u_data, E | | L5-L7; L8; L7 |
| ids; free chapters | F, I; Ch | | estimate until S4; outline |

Counts without command or file say "estimate". The controller creates the draft mission (type design) and opens one request with datum-studio_studio_mission_request_decision (layers, counts, formula), options `scope-accept` and `scope-revise`. No breakdown before the person's scope-accept. scope-revise: file a revised request superseding the old one. Autonomous mode: no request; record a C decision "Scope accepted (autonomous): <layers>; inventory <counts>". The scope answer never approves the plan.
S0 also creates the project database (datum-studio_studio_data_open create: true, scanRoots); inventory counts come from its reply counts. Collected records go into it and analysis runs on its queries (skill database-standard).

## 2. Plan size from the inventory

Rows R = S1 (1 + d) + S2 (r) + S3 (3 u_RP) + S4 (a + 1) + S5 (2 + 2 u_UI) + S6 (2 + u_UI + u_data) + S7 (ceil(N_id / K) + ceil(Ch / K) + u_UI (C + 2)) + S8 (1) + S9 (9) + S10 (2)
Children N = Src + u_RP (Sec x Rol) + N_id + Ch + P_dd + P_fig + P_patch
N_id = F + I; C = ceil(Sc / 6); K = 40 children per parent; P_dd = ceil(Ch_total / 3), Ch_total all chapters; P_fig = ceil((N_id + Ch) / 10); P_patch = P_dd (drop those without a finding). Constants are tunable.
The breakdown equals the formula or names each difference with its reason. The S4 catalogue fixes F and I; the refinement row adds or drops children by decision, MAJOR above 30 % more effort (skill swarm-grading).

## 3. Stages S0-S10

u_X: layer X is in scope.

| Stage | Rows (role: step) | Phase / kind | Depends on |
|---|---|---|---|
| S0 Scope contract | no rows (section 1) | before approval | - |
| S1 Source register | data-collector: register and digests (fan-out per source); data-collector: work-debt and number origins (d = 1) | analysis/research | approval |
| S2 External research | researcher: market and product; researcher: UI patterns (u_UI); researcher: regulation and competitors | analysis/research | approval |
| S3 Product and roleplay | product-analyst: personas per segment; product-analyst: roleplay (fan-out per sector x role); product-analyst: fold the feedback | analysis/research, analysis/synthesis | S1:B, S2:B; each step on the one before :B |
| S4 Core analysis | business-analyst: requirements; business-analyst: business process; system-analyst: function catalogue (F-) and integrations (I-); data-analyst: data model (E-); task-architect: refine the breakdown (agent architect) | analysis/synthesis, analysis/spec | fold :B; refinement on all S4 :B |
| S5 Design | solution-architect: HLD; solution-architect: UI standard (u_UI); system-designer: screen map (u_UI); controller: design gate | hld/spec, hld/gate | S4:B; gate on all S5 :B |
| S6 Specification | system-designer: LLD; figure spec per id; screen spec per cluster (u_UI); DDL and ERD (u_data) | lld/spec | design gate :B |
| S7 Production | document-writer: narrative then figure per id (fan-out); document-writer: chapters (fan-out); coder: screens per cluster; app shell and router; screenshots once (u_UI) | lld/draft | S6:C; screenshots on screens :B |
| S8 Assemble | document-writer: assemble (integrator; checks `merge-check closing-chapters`) | lld/draft | all S7 :B |
| S9 Integrated verification | S9-1 document-writer: render once; S9-2 verifier: DD round 1 (fan-out); S9-3 verifier: figure gate (fan-out); S9-4 security-review: security; S9-5 document-writer: patches (fan-out); S9-6 document-writer: re-import (integrator, `merge-check`); S9-7 verifier: DD round 2 (patched); S9-8 document-writer: reading flow (integrator); S9-9 verifier: cold read (fresh agent) | review/test, review/review, lld/draft | S9-1 on S8 :B; S9-2..4 on S9-1 :B; S9-5 on S9-2..4 :B; then serial |
| S10 Issue | S10-1 document-writer: final render after the last edit; S10-2 verifier: publish check (sha256, paths, letter) | review/test, review/publish | S10-1 on S9-9 and every edit row :B; S10-2 on S10-1 :B |

## 4. Dependency rules

- D-1 An assemble, gate or synthesis row depends :B on every row it collects.
- D-2 :C only to read a spec or contract (S6 files); never for summarised content.
- D-3 A row depends only on rows whose files it reads.
- D-4 A figure follows its narrative in the same child; a figure row outside a fan-out depends :B on its id's narrative.
- D-5 Partitionable work (review, patch, screen cluster, write scope) runs in parallel; only the integrator's import is serial.
- D-6 Publish depends on the final render, the final render on the last edit row.

## 5. Ownership rules

- O-1 Every write row fills ownership: paths, or `studio <docKey> integrator` for the one integrator; other writers own draft files only.
- O-2 The title's role matches the agent (analyst roles: analyst; architect roles, system-designer: architect; security-review: verifier); analysts write 02_research/ or 03_masterplan/, verifiers 08_verification/.
- O-3 A person gate is a gate row, agent controller, that opens a decision request naming itself in blockingRows (else GATE_UNDECIDED); never a planner or worker row.
- O-4 Design, analysis and verification rows keep their tier.
- O-5 A mission writes only under its own docs/<mission>/, plus docs/00_register/ by its S1 rows and the data tools.
- O-6 A researcher row has one expected .md under docs/<mission>/02_research/, saved by Swarm; a curation row only after RESEARCH_OUTPUT_PATH_REFUSED.

## 6. Fan-out rows

A unit is a child, not a row, when it shares agent and kind with its siblings, needs none of them and is an inventory unit. Send `children` on the parent with datum-studio_studio_mission_update_row: `{id, label, output}` adds a pending child, `{id, status: "running"}` starts it, `{id, status: "done"}` once its outputs exist, non-empty and newer than its start, `{id, status: "dropped", note}`. After approval it needs a decision. Ids are inventory ids (SRC-012, F-A1), pattern `^[A-Za-z0-9][A-Za-z0-9-]{0,39}$`, unique ignoring case. Over 40 children is SCHEMA_INVALID: add a parent row. A narrative-and-figure child joins two outputs with `; `. Start the parent, then send one task per child, starting it in the same message; the brief names mission, parent, child id and the only paths it writes. The parent is done when all children are done or dropped and one is done, else CHILDREN_OPEN. Checks `merge-check` make the close refuse CHAPTER_INCOMPLETE for a chapter without heading or opening paragraph, or a figure without number; `closing-chapters` adds section 10.

## 7. Figure gate

Per figure: in S9-3 (partitions of 10) and by the writer before closing an S7 child. Machine gate: datum-studio_studio_figure_preview with zero defects; datum-studio_studio_document_status on the assembled document. Eye-check the exported PNG.
- FG-1 Title: one conclusion sentence, not the caption repeated, at most two lines; DATUM-41 absent.
- FG-2 Key: each line kind, accent, hatch and symbol used has a label `{symbol, label}`; DATUM-40 absent.
- FG-3 Notes: ASUMSI and PERTANYAAN TERBUKA when the figure rests on an assumption, limit or estimate.
- FG-4 Source: SUMBER names document and clause, with the provenance mark; DATUM-34 absent.
- FG-5 Number: the figure is numbered; DATUM-30 absent.
- FG-6 Bands: no FIGURE_OVER_CAPACITY with checkId DATUM-33-pita; if refused, split the figure (overview, detail), never drop the key.

## 8. Render at gates and issue

Render only in S9-1 and S10-1 with datum-studio_studio_render, passing `mission` and that row as `row`; use `wait: false` and its `jobId` when a render may outlast the client wait. Between gates, only the section 7 tools; the S8 integrator row closes on its write checks, without a render. An edit after the final render voids S10-1. Final files land in docs/<mission>/11_deliverables/; the close reply lists `finalFiles` (absolute, newest revision, `fileId`), pasted in the report; S10-2 checks each `fileId` with datum-studio_studio_file_verify.

## 9. Revisions and the source register

- R-1 A revision of the same document extends the same mission: datum-studio_studio_mission_set_status `{to: "draft", extend: {kind: "revise", reason, targetRev}, quote}`; the person re-approves the extended plan on the card. A different deliverable type gets a new mission with parent.
- R-2 First added row: "system-analyst: impact analysis for Rev <X>" (analysis/synthesis) on the request, the reply's `register` block, open items and catalogue; output 02_research/NN_impact_rev_<x>.md: layer, id, change (changed, new, removed, unchanged), reason, chapters, rows to add.
- R-3 Rows only for changed or new ids and sources; a new layer gets only its S3-S7 rows; no repeated research or roleplay.
- R-4 Verify only affected chapters, plus one full render and their cold read.
- R-5 Once the extension starts, file a request with context `doc_rev_issue document=<id> from=<current> to=<target>`, options `approve`, `decline`; never set the letter yourself. On DOC_REV_NOT_ISSUED render the whole document first. The close is refused DOC_REV_TARGET_OPEN until the target letter is issued or the request declined. Once the person has issued it, the integrator changes the document with datum-studio_studio_edit (or a chapter import): a whole datum-studio_studio_write is refused.
- R-6 The S1 row updates the register: a changed source gets a new digest; its old line says `superseded by <id>`.

Register: docs/00_register/sources.md, starting `# Source register` and `roots: <folder>, <folder>`; digests in digests/<SRC-id>.md beside it, first line `source: <path> sha256: <hex>` (`shasum -a 256`). Paths project-relative; kind research, roleplay, catalogue, standard, debt or numbers; status current, `superseded by <id>` or `invalid: <reason>`. Under `## Sources` and `## Results`:
`| id | path | sha256 | bytes | digest | mission | date |`
`| id | kind | path | sha256 | mission | row | status |`

## 10. Closing chapters

Before annexes the document ends with chapters headed exactly RENCANA IMPLEMENTASI (phases, work packages, owners, risks, milestones) and SPESIFIKASI (interfaces, entities and DDL, screens, acceptance criteria), traced to catalogue ids.
