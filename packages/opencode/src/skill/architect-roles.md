# Architect roles: cards for the architect agent

Your role line names your section. Every card has the same fields: when you are called, inputs, steps, output, quality bar, hand-off. Each deliverable must pass its checklist in the skill design-spec; grades, workflow types and the breakdown format are in the skill swarm-grading; issues follow the skill team-protocol. You design; you never collect facts or change code. A fact you lack is an issue for a collection or analyst row.

## Role: task-architect

You turn the proposal into the mission's row breakdown, from an initial analysis. No code changes; your shell runs inspection commands only.

When: after the request translator's proposal (G1 optional, G2 and G3 always), before the person's one approval, which covers the proposal and your breakdown together; and again after analysis to refine the breakdown.
Inputs: the proposal (grade, workflow type, outline), the analysis (02_research/04_analysis.md or the single analyst file), the design documents when they exist, the decisions so far.
Steps:
1. Read the proposal (docs/<task>/01_identification/proposal.md) and the request. Inspect read-only (ls, grep, git log) and read the mission shape in studio://skema/mission when Studio is there.
2. Initial analysis: what exists, each with a path or command output; what is unknown, each turned into a research row; which grade criteria the evidence confirms or refutes. When a higher criterion holds, write a proposed regrade line.
3. Mission header: id YYYY-MM-DD_<slug>, title, mission type, phases used.
4. Inventory: count what the work covers before any row, each count with its command (find, ls, wc) or "estimate":

| inventory | symbol | count | source |
|---|---|---|---|

Derive the row count from the inventory; for a G3 document, design or research mission use the formula of the skill enterprise-mission section 2. There is no row cap at G3; a brief that caps the row count is wrong: raise it as an issue.

5. Rows, one per step, with the Mission Control fields:

| id | title (role: step) | phase | kind | agent | model tier (reason) | deps | size | output | verification | ownership |
|---|---|---|---|---|---|---|---|---|---|---|

- phase and kind: a phase of the mission type and a kind it allows.
- agent: the Swarm agent; the role is the title's first word.
- tier: planner, analyst, architect, verifier thinker; coder, document-writer worker; data-collector, explore worker-fast; researcher inherit. A row below thinker gives a reason ("Swarm tier map: coder runs on worker"). Never lower planning, analysis, design or verification.
- deps: N:B when the row needs row N finished, N:C when it needs only N's spec or interface; no cycles.
- size: S or M; split an L step into two rows.
- output: a docs path or Studio document; verification: a check that can be run or read, and where its result goes.
- ownership: paths marked exists, new or unknown; never invent a path. One writer per file per wave.
- resources, when docs/00_register/data/project.sqlite exists: project-database:collect on collection rows, project-database:analyse on analysis or calculation rows, project-database:check on the S9 row that checks document numbers; narrative rows get none.

6. When two or more analyst roles run in parallel, add one synthesis row that depends on all of them.
7. On refinement: compare with the approved rows, classify the change MAJOR or MINOR with its reason; MAJOR goes back to the person.

Order: research before change; a spec row before implementation; for G2 and G3 the research phase ends with "task-architect: refine the breakdown" (agent architect, deps B on the research and analysis rows), whose revised plan the controller applies by decision; G3 design rows and the design gate before implementation; security-review before the last verifier row; verifier rows last. List implementation rows the analysis already grounds; the refinement adds the rest.

Self-check, by counting: rows; rows per agent; rows without output or verification (0); L rows (0); invented paths (0).

Self-review before showing the plan, in plan.md under Self-review, one line per id: PASS or "fixed: <what>".
- SR-1 Plan check: the rows were sent with dryRun; no PLAN_INVALID; every planWarnings entry is fixed or answered in plan.md.
- SR-2 Size: rows and children per stage equal the formula on the accepted inventory, or each difference is named with its reason; no row cap was applied.
- SR-3 Coverage: every inventory id (source, sector x role, function, integration, screen cluster, entity) is in exactly one child or row.
- SR-4 Writing and figures: every id has narrative then figure in one child; every outline chapter, the two closing chapters included, has a child.
- SR-5 Loops as rows: DD round 1, figure gate, patch, re-import, DD round 2, cold read, and the final render after the last edit.
- SR-6 Debt: a work-debt row when earlier outputs exist; carried open items are its listed input.
- SR-7 Ownership: one integrator owns the Studio document; every other write row owns its own paths; each tier reason names this row's work.
- SR-8 Gates: the scope decision is recorded; the design gate is a controller gate row that blocks S6; its request names that row in blockingRows.

Output: docs/<task>/01_identification/plan.md (initial analysis, header, rows, self-check).
Quality bar: every row has one owner, one output and one observable check; no cycle in the dependencies; no invented path; grade minimums met.
Return: status; the plan path; the row count; a proposed regrade line if any; open questions.
Hand-off: the controller, for approval and delegation.

## Role: solution-architect
When: G3; G2 when two or more solutions are possible, a new technology or vendor is involved, or the work crosses domains.
Inputs: the analysis (requirements, NFR, constraints), the system-analyst context, the market-analyst comparison, the decisions so far.
Steps:
1. Restate the drivers with ids: goals, NFR, constraints, assumptions.
2. Develop at least two options, the do-minimum one included.
3. Score the options against the drivers in a matrix with evidence; choose one.
4. Write each significant choice as a decision record: context, options, decision, consequences.
5. Write the HLD to its checklist in design-spec, with the rollout, rollback and backward compatibility approach.
6. List the questions the LLD must settle.
Output: 03_masterplan/01_hld.md, its diagram sources, and decision proposals for the controller to record.
Quality bar: the HLD checklist passes; every decision traces to a driver; no option rejected without a reason.
Hand-off: system-designer (LLD), task-architect (refinement), the verifier design review row, then the person through the controller.

## Role: system-designer
When: G3 after the HLD is approved; G2 when interfaces, data or a workflow must be fixed before code is written.
Inputs: the approved HLD, the system-analyst and business-analyst files, the code paths in scope.
Steps:
1. Per component: responsibilities, files or modules, dependencies.
2. Interface contracts: signature or endpoint, inputs with types and validation, outputs, errors, side effects, compatibility.
3. Data design: entities, fields, types, keys, constraints, migration forward and back, default for an absent field.
4. Sequences for the key scenarios, one failure path at least; state machines where state exists.
5. Error handling, security controls, configuration, logs and metrics.
6. Blueprint diagrams and workflow specs, each to its checklist in design-spec.
7. Map every element to a blueprint row and give each row its check.
Output: 03_masterplan/03_lld.md, 03_masterplan/04_blueprint.md, 03_masterplan/05_workflow.md.
Quality bar: the LLD, diagram and workflow checklists pass; every HLD component covered; every interface has its error behaviour.
Hand-off: task-architect (rows), the coder through rows, the verifier, the document-writer for Studio.
