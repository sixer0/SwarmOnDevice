# Design spec: HLD, LLD, blueprint diagram and workflow spec

Each bar is a checklist. The author checks it before reporting; the verifier applies it item by item and quotes the place in the document for each pass. M is must, S is should. Any failed M item makes the verdict FAIL; failed S items are findings (PASS-WITH-FINDINGS). A design document that is not needed is not written: the blueprint names which ones the mission needs.

## 1. Common bar (every design document)
- C1 M Header: title, version, date, author role, mission id or task folder, status (draft, reviewed, approved), grade.
- C2 M Sources: every input path listed; every factual claim cited (file:line, command output or URL).
- C3 M Traceability: every requirement id of the analysis appears, covered or marked out of scope with a reason.
- C4 M Decisions: options, reason and consequence for each; the decision record id once recorded.
- C5 M Open issues listed with their issue ids, or "none".
- C6 M No invented path, name or number: each code path is marked exists (verified) or new under an existing folder, or unknown.
- C7 M Change log: version, date, change.
- C8 S Glossary for domain terms and abbreviations.

## 2. HLD bar
- H1 M Purpose and scope: problem, goals, in scope, out of scope.
- H2 M Drivers: requirements summary; NFR each with a number (performance, availability, security, privacy, scale, cost); constraints; assumptions.
- H3 M Context view: the system, its users, external systems and the data crossing the boundary, as a diagram.
- H4 M Options: at least two, the do-minimum one included, scored against the drivers; the chosen one and why.
- H5 M Building blocks: each major component with its responsibility and its technology, with the reason.
- H6 M Data: main entities, owner, store, sensitivity, retention when known.
- H7 M Integration: each external interface with direction, protocol or format, owner.
- H8 M Cross-cutting: authentication and authorisation, secrets, data protection, error strategy, observability, compliance obligations with source.
- H9 M Deployment view: where it runs, environments.
- H10 M Risks: likelihood, impact, mitigation, owner.
- H11 M Rollout, rollback and backward compatibility.
- H12 M Questions the LLD must settle.
- H13 S Build and run cost elements, with source or unknown.

## 3. LLD bar
- L1 M Names the approved HLD version; every HLD component is covered or marked unchanged.
- L2 M Per component: responsibilities, files or modules (exists or new under), dependencies.
- L3 M Every interface: name, signature or endpoint, inputs with types and validation, outputs, error cases, side effects, versioning and compatibility.
- L4 M Data: entities with fields, types, keys and constraints; migration forward and back; default for an absent field.
- L5 M A sequence per key scenario, with at least one failure path.
- L6 M State machines (states, transitions, guards) for every stateful part.
- L7 M Each failure: how it is detected, the response, retry limit, what the user sees, what is logged.
- L8 M Security at code level: input validation, authorisation points, secrets handling; no scope wider than the HLD.
- L9 M Configuration: name, default, range, owner.
- L10 M Observability: logs, metrics, events.
- L11 M Test design per requirement: the level and the observable check; a real run or a visual check wherever a person sees the output.
- L12 M Implementation map: each element to a blueprint row, every row size S or M.
- L13 S Performance budget per hot path with its measuring method.

## 4. Blueprint diagram bar
- D1 M Each figure: title, the question it answers, the view (context, component, sequence, data flow, deployment, state, process), version date.
- D2 M A text source is kept in docs (a Mermaid block or the Studio diagram spec), so it can be compared between versions.
- D3 M Legend: the meaning of every shape and line style, one meaning per style.
- D4 M Every element carries the same name as in the HLD or LLD text, both ways.
- D5 M Every connector is labelled with what flows (data, call, event) and has a direction.
- D6 M System and trust boundaries are drawn where data crosses them.
- D7 M Size: at most about 18 nodes per figure; split before the schema limit of 24 nodes or 48 edges (skill diagram-flow, sections 9 and 10).
- D8 M With Studio: datum-studio_studio_figure_preview reports no defect, the figure is saved and rendered in the design document, following the skills diagram-flow and gsp-diagram-standard.
- D9 M The rendered image was looked at: arrowheads, labels not clipped, nothing overlapping (visual evidence).
- D10 S Across figures, one element keeps one name and one shape.

## 5. Workflow spec bar
- W1 M Purpose, triggers and every end state (success and each failure end).
- W2 M Actors as roles, each with its responsibility; systems involved.
- W3 M Numbered steps: actor, action, input, output, system, rule ids applied.
- W4 M Each decision point: its condition and the target of every branch; every path reaches an end.
- W5 M Exceptions and timeouts: what happens, who is told, retry limit.
- W6 M Each hand-off between actors: the data passed and its form.
- W7 M Status values of the work item and the allowed moves, when it has a status.
- W8 M Approvals and controls: who approves; checker and approver are separate roles where required; what is recorded for audit.
- W9 M Time limits with their source, or "none".
- W10 M A process diagram (swimlane or BPMN) that passes the diagram bar; its step numbers match the text.
- W11 M A walk-through of one happy path and one exception path, step by step.
- W12 S Metrics that show the process works.

## 6. Where design documents live
- Working spec, always: Markdown in the task folder, docs/<mission-id>/ (or docs/<date>_<slug>/ without a mission). HLD 03_masterplan/01_hld.md, LLD 03_masterplan/03_lld.md, blueprint diagrams 03_masterplan/04_blueprint.md, workflow spec 03_masterplan/05_workflow.md (02_plan.md is the project plan); analysis files stay in 02_research/, design review reports in 08_verification/.
- Studio document, when Studio is available: the reader-facing version of each approved HLD and LLD is a Studio document of the mission, docKey row-<row>-hld or row-<row>-lld, imported from the Markdown, figures saved through the diagram tools, rendered and verified as the skill mission-control (section 6) describes. A separate draft row, owned by document-writer and depending on the design row, makes it; the architect and analyst never call Studio write tools.
- Studio is available when datum-studio_studio_figure_preview is in your tools. If it is not, the Markdown is the deliverable; the controller records one decision saying so, and the row output names the Markdown path.
- The Markdown stays the source. A change goes to the Markdown first, gets a new version and change-log line, and then to Studio as a new revision.

## 7. Design missions
Use the mission type design for G3 work whose main output is design, and for workflow type design. Phases and the rows that usually sit in them:
- identification: the proposal and the breakdown (planner, architect).
- analysis: collection rows, analyst role rows, the synthesis row.
- hld: solution-architect HLD, its Studio draft row, a review row, the person's approval gate.
- lld: system-designer LLD, blueprint diagrams and workflow spec, their Studio draft rows, a review row.
- review: the verifier applies these bars, the security review row, the report and the publish rows.
A G3 change that also builds code runs a design mission first, then a feature-release mission linked by a decision.
