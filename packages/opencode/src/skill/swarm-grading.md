# Grading and workflow types

Grade every request before you choose a path. The grade sets depth (roles, rows, gates); the workflow type sets shape (phases). Both are recorded once as a decision.

## 1. Grade

The highest grade with one criterion that holds decides. When in doubt, take the higher grade: a criterion you cannot yet check (for example the file count) counts as holding.

| Grade | Choose it when any of these holds | Path |
|---|---|---|
| G0 Direct | a question, explanation or lookup; one obvious edit in at most 1 file; no design choice | Do it yourself. No mission, no docs folder, no delegation. |
| G1 Standard | 1 domain; about 2 to 5 files; no external research; low risk; easy to undo | Short plan and a mission; coder rows, then verifier rows; planner optional. |
| G2 Complex | more than 1 domain or area; a spec is needed; external research; the cause of a fault is unclear; more than 5 files | request-translator proposal, task-architect breakdown, research rows, at least 1 analyst role row, spec, implementation, verifier. A MAJOR refinement goes back to the person. |
| G3 Enterprise | design deliverables (HLD, LLD, blueprint, workflow spec); several stakeholders; security, data or release risk; effects that are hard to undo | All of G2, plus design rows or a design mission by solution-architect and system-designer, at least 2 analyst roles, a security-review row, and the person's approval of the design before implementation. |

Not G0 when there is a second file to change, a choice between designs, a command that changes state outside the project, or the person's private data moves. A file counts when the work creates or changes it. A domain is one part of the product or subject: UI, data store, build and release, security, docs, one external system.

Examples:
- "Rename the heading Intro to Overview in README.md": G0. Edit it and say what changed in one line. No skill, no mission.
- "Add a --json flag to the export command, with a test": G1, enhancement (1 domain, 3 files).
- "Exports are sometimes empty on Windows; find out why": G2, debug (cause unclear), even if the fix is one line.
- "Add single sign-on with the company directory": G3, enhancement (security risk, several stakeholders, HLD and LLD).
- "Change the date format everywhere": G2 by doubt until explore shows at most 5 files.

Who grades: you grade first. For G2 and G3 delegate request-translator for the proposal, then task-architect for the breakdown (planner-roles and architect-roles have their formats). Either may raise the grade with evidence; lowering needs evidence that the criterion is false. Subagents propose a grade line; only you record it.

## 2. Record the grade

After the real datum-studio_studio_mission_create and before asking for approval, record one decision with datum-studio_studio_mission_record_decision, by controller. Its text is one line, exactly:

Grade G<n> <Name>; workflow <type-id>; criteria: <short list>

Example: Grade G2 Complex; workflow debug; criteria: cause unclear, 2 areas (export, file system)
Optionally end that same line with "; basis <proposal or plan path>"; never add a second line (the store refuses a line break). Without Mission Control write the same line, with date and who, in docs/<task>/09_decisions/decisions.md. G0 records nothing.

## 3. Workflow types

Choose by the deliverable, not by the words of the request.

| Type | Use it for | Mission type | Extra rows and gates |
|---|---|---|---|
| direct | G0 only | none | none |
| enhancement | add or change behaviour of something that exists | feature-release | a regression check row |
| new-project | build something new | G3: design, then feature-release, linked by decision; else feature-release | build starts after the design mission is done |
| refactor | change structure, keep behaviour | feature-release | a baseline test row before the first change, the same check after |
| migration | move data, platform, schema or version; at least G2 | feature-release | a rollback row (kind test, rehearsed) before the cut-over |
| debug | find and fix a fault | debug | no fix row before a reproduce row is done |
| research | answer a question with evidence | research | no implementation rows |
| design | HLD, LLD, blueprint or workflow specs are the deliverable | design | a gate row: the person approves the design |
| document | produce a document | document | the Studio gate per row |
| administration | plans, status reports, PM and BA work | document | project-planner or pm-analyst rows |

The phases and kinds each mission type allows are in the resource studio://skema/mission. debug has no spec or research kind: in G2 debug the diagnosis output is the spec and the refinement row uses kind gate; feature-release holds design rows in its research phase (kind spec) and a design gate (kind gate).

## 4. Rows and gates per grade

Row agent is the Swarm agent; the title starts with the role and a colon ("system-analyst: map the export data flow"). Delegate with the task tool using the role name.

| Grade | Rows that must exist | Gates |
|---|---|---|
| G1 | coder: coder-execution; verifier: verifier last | approval |
| G2 | proposal and breakdown before the mission; research rows; analyst: at least 1 role; a spec row; architect: task-architect refinement at the end of research; implementation; verifier last | one approval, after the breakdown; it covers the proposal shown with it; MAJOR refinement to the person |
| G3 | all of G2; architect: solution-architect and system-designer; analyst: at least 2 roles; verifier: security-review before the last verifier row; planner: project-planner above 12 rows or 3 waves | the same one approval; design gate after the HLD (datum-studio_studio_mission_request_decision with blockingRows = the first implementation rows); security-review before close |

G3 document, design or research deliverable: load the skill enterprise-mission. Its scope decision comes before the breakdown, its formula sets the plan size, and there is no row cap at G3; a brief that caps the row count is wrong.

## 5. The mission grows by decision

After approval each change needs a decision recorded first, its id on the patch: add a row (next free id, deps say when it runs), re-phase a row or change its kind within the mission type, change deps, agent, size, output or verification, drop a row with a note (never to pass a gate). Rows cannot be reordered (order them with deps); phases cannot be added; the mission type cannot change.

Stage decision text: Stage <add|re-phase|re-dep|drop> rows <ids>: <reason>; grade G<n>
Example: Stage add rows 6, 7: export also writes the cache, a second domain; grade G2

MAJOR (new scope, different agents, effort up more than 30%, new modules, intent changed, flow restructured, or against what the person approved) goes to the person with datum-studio_studio_mission_request_decision, blockingRows = the new rows and the rows that wait for them. MINOR is your decision, reported in the next update.

Regrade upward:
1. A criterion of a higher grade is shown true by evidence. The agent that found it proposes a regrade line in its report.
2. Record the new grade line with supersedes = the previous grade decision, ending "; regrade from G<m>: <trigger>".
3. Add the rows the new grade needs with that decision; re-dep the rows that must wait.
4. To G3, or MAJOR: ask the person first. A MINOR G1 to G2 regrade: your decision, told in the next update.
5. Running rows go on unless their input changed; then block them with a note.
6. If the mission type cannot hold the new rows: create the right mission (draft) with the done outputs as inputs, record a decision in both, set the old one cancelled with supersededBy = the new id (datum-studio_studio_mission_set_status), and ask the person to approve the new one.
7. Direct work that turns out to need a second file or a design choice: stop, say the new grade in one line, start the workflow.

Downward only on evidence that the criterion was false, as a new grade line with supersedes; never to skip a gate.
