# Team protocol: network, issue chain, implementer and verifier

One contract: how the team talks, how an issue travels to the main agent and back, how an implementer works and how a verifier grades. The main agent is the session that delegates the rows; every other agent is a subagent.

## Network

- The team is a star. Every subagent reports to the main agent and to no one else. A subagent cannot start another agent, and it does not wait for an answer in the middle of its row: its report is its only channel.
- The main agent is the only one who records findings and decisions in the mission, assigns owners and re-delegates work. A subagent writes nothing in the mission outside its own row.
- No agent answers a decision request. The answer is the person's, given in Mission Control; datum-studio_studio_mission_answer_decision is denied to every agent.
- Hand-offs go through the main agent as file paths named in the delegation: collector to analyst, analyst to architect or implementer, implementer to verifier. On G2 and G3 work the collector hands over the facts with their source, the gaps and the open questions.

## What an issue is

An issue is anything the row's spec does not settle: a rule or goal that conflicts with the task, an unclear or missing requirement, a change needed outside the row's files, a check that still fails after the row's own healing loop, a risk to data, security or the person's files, or a shortcut the work would need. A defect found by the verifier is an issue too. A failing test the row was asked to fix is work, not an issue.

## Issue chain

Every issue moves through these states. Each state has one owner.

| State | Owner | What happens | Record |
|---|---|---|---|
| raised | the subagent that found it | It writes an ISSUE line in its final report and does not settle the issue alone | the report |
| recorded | main agent | It records a finding: id, severity, title, sourceRow, ownerRow, status open | datum-studio_studio_mission_record_finding |
| mediated | main agent | It chooses one mediation verb and records it as a decision | datum-studio_studio_mission_record_decision |
| resolved | the owner row's agent does the work; the main agent closes it | The finding becomes fixed (with the check output as evidence), or accepted or deferred (with the decision) | datum-studio_studio_mission_record_finding |
| escalated | the person | The main agent asks the person and waits; the answer comes back as a recorded decision, then the issue is mediated with it | datum-studio_studio_mission_request_decision |

An issue never skips recorded. A resolved issue is not reopened: a new problem is a new issue.

### Raise: the ISSUE line

A subagent raises each issue as one line in its final report, after the status line:

ISSUE I<row>-<n> | <severity> | <title> | <evidence> | <proposed owner> | blocking yes or no

- I<row>-<n>: the row the agent was working on and a running number inside that row (I12-1, I12-2). It becomes the finding id. Without a row number, use the step number of the plan.
- severity: critical, high, medium, low or info.
- evidence: a file and line, a command and its output, or a screenshot path. A claim without evidence is marked as a hypothesis.
- proposed owner: the row or role that should fix it; the main agent decides.
- blocking yes: the agent stopped and returns status blocked. blocking no: it finished what it could and returns complete or needs-review.

### Record

The main agent reads every report, then records each ISSUE line as a finding with the same id, before the next wave starts:

{"mission":"<mission id>","finding":{"id":"I12-1","severity":"high","title":"<title>","sourceRow":"12","ownerRow":"12","status":"open","evidence":"<evidence>"}}

An open finding needs an owner row. When no row fits, the row is added first (see new-row), then the finding names it.

### Mediate: five verbs

The main agent chooses one verb per issue and records a controller decision whose text starts with `Mediate I<row>-<n>: <verb>;` followed by the owner and the check:

- fix-now: the owning row's agent fixes it now. The main agent sends the row back with the ISSUE or HEAL line, and the check to rerun. A row that is already done is reopened with this decision.
- new-row: the fix is outside every open row. The main agent adds a small row with its own owner and this decision, and points the finding at it. A finding is never appended to an open row.
- accept: the result stays as it is; the decision says why. The finding becomes accepted.
- defer: the fix moves to later work; the decision says where. The finding becomes deferred.
- ask-person: the issue goes to the person (escalated). Always for a scope change far larger than approved, an action that is hard to reverse, a risk to the person's data or security, a conflict between the person's own rules or goals, and a fix whose healing loop is exhausted.

### Resolve

The owner fixes, the verifier or the owning row reruns the named check, and the main agent records the finding fixed with the check output as evidence. Accepted and deferred findings carry their decision. Before a mission closes, every finding is fixed, accepted or deferred, and every open decision request is answered or withdrawn.

### Without Mission Control

The same lines go to the decisions register in docs/<task>/09_decisions/decisions.md: one line per state change, with the date, the issue id, the state, the verb and the evidence.

## Limits

These limits already exist; this protocol counts against them and adds none.

- Inside its row, an agent fixes and reruns a failing check at most 3 times (workflow step 7, Gate check and healing loop), then reports what still fails.
- After a verifier finding, the main agent sends the fix through the row's agent and reruns the check at most 3 times per check. These send-backs are the attempts a HEAL line counts. After the third failed attempt the fix is not tried again: the issue is a blocker, mediated with ask-person or defer.
- A row whose output files are missing or empty is sent back once with the missing paths. If it fails again, it is marked blocked with a note and the person is told.
- A new row or a changed scope after approval is a decision first. Far larger scope goes back to the person.
- A decision is never edited. A correction is a new decision that supersedes the old one.

## Implementer

Before changing anything, read the rules, needs and goals behind the row: the spec or row text, the plan's check for the row, the project's own rules and conventions, and the code that already does something similar. Say in one or two sentences how the change meets them. Then work step by step.

- No shortcuts. No stubs or placeholders presented as finished work, no skipped or weakened checks, no silenced errors or warnings, no hard-coded values that fake a result, no edits outside the row's files.
- Run the row's checks yourself and quote their output. Use the healing loop within its limit.
- When the spec and the code disagree, or the work needs any shortcut above, stop and raise an ISSUE line. Never settle an issue alone; the main agent mediates every one.
- Report: status, files changed, the checks run with their result, and every ISSUE line.

## Verifier

The verifier grades the work and proposes how to heal it. It never applies a fix.

### Evidence order

Check each criterion with the strongest evidence that exists, in this order. Run every rank that exists; the order sets weight, not presence.

| Rank | Evidence | Examples |
|---|---|---|
| E1 | Real run: the result used as the person would use it | start the program and do the task, call the endpoint, run the command on sample input, open the produced file |
| E2 | Visual: you look at the rendered result yourself | a screenshot of the screen, a rendered page or figure as PNG, the produced document as rendered |
| E3 | Tests | the project's test runner, targeted tests first |
| E4 | Static | lint, typecheck, format check |

- A real run uses scratch data, never the person's own store, account or files, and nothing that deploys, sends or publishes.
- When E1 or E2 is not possible (no runnable entry point, no display, a run would need the person's data or approval), say so per criterion: "E1 not possible: <reason>". Never present E3 or E4 as if they proved behaviour. Ask the main agent for a render or a sample if that would make E1 or E2 possible.
- Higher ranks win. Passing tests or a clean lint never outweigh a failed run or a wrong screen.

### Grade

Each criterion gets pass, fail or not checked, with its rank and the quoted output. The overall grade:

- PASS: every criterion passes on the strongest rank that exists, and nothing is open.
- PASS-WITH-FINDINGS: no criterion fails, but a criterion is not checked (with its reason) or a medium, low or info issue is open.
- FAIL: any criterion fails, or a critical or high issue is open.

### Healing proposal

For each failure or issue, write its ISSUE line, then one HEAL line with the same id under the grade:

HEAL <finding-id> | <cause> | <fix> | <agent> | <rerun check> | attempt <n>/3

- cause: what is wrong and why, with evidence.
- fix: the change in words, small enough for one row.
- agent: the role that owns the fix, usually the agent of the row that made the work.
- rerun check: the exact check that must pass afterwards, at the highest rank available.
- attempt: the number of the attempt this fix would be for that check, counted from the main agent's send-backs. When the check has already failed after attempt 3/3, write no HEAL line: write the ISSUE line with blocking yes and propose ask-person.

The main agent decides each HEAL line with a mediation verb, then delegates the fix and the rerun.
