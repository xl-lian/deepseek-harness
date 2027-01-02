---
name: science-agent
description: >
  Domain-general auditable research campaigns with science-agent: predictive modeling, scored
  artifact search (packing/optimization), and equation discovery, each driven by a domain pack.
  Use this skill when the user asks to run, continue, or improve experiments in a science-agent
  workspace that is not a Kaggle competition, to set up a new domain (equation discovery, a pinned
  scorer), to run N rounds or "until target/overnight", or to ask why a campaign stopped.
  Triggers include "science agent", "campaign", "run experiments", "continue", "equation discovery",
  "symbolic regression", "pinned scorer", "跑实验", "继续实验", "接着跑", "跑到目标". For Kaggle intake and
  submissions use science-agent-kaggle; for an open research question in any field use
  science-research, which runs the prompt-driven research-loop workflow.
version: 0.14.0
---

# Science-Agent Campaign Orchestrator

A **campaign** is the top-level loop: preflight, then `plan → round → judge → close → gate` until the
judge stops it or a hard limit fires. By default (`selection: "llm"`) the `sa-judge` agent makes every
choosing decision (which proposals run, which screened candidates are confirmed, the round's pick,
hypothesis rulings, the outcome, the next mode and strategy, stopping, the final pair) from
`sagent round evidence`, a bundle **without CV metric values**; `sagent` validates and records each
judgment. `selection: "code"` restores the deterministic rules. A **round** is one auditable experiment cycle. A **domain pack** tells both
what a run must emit and how the verifier ladder routes. Truth lives in `.sa/` and comes from
package-owned verifiers; the workflows only orchestrate.

## DeepSeek Harness runtime

You are running inside the DeepSeek Harness (dsh), not Claude Code. The runtime mapping:

- File and shell tools are `read`, `write`, `edit`, `glob`, `grep`, `bash`.
- Subagents are the preset's per-role tools: `sa_scout`, `sa_hypothesis`, `sa_engineer`,
  `sa_verifier`, `sa_statistician`, `sa_reporter`. Each gets its own persona and inherits this
  preset's tools, skills, MCP servers, and hooks. The generic `subagent` and `subagent_fork` tools
  also exist for tasks outside the science-agent roles.
- The MCP server registers `mcp__science-agent__sa_*` tools. They mirror the `sagent` CLI; pass the
  `workspace` argument explicitly when the session workspace is not the launch directory.
- The dsh `workflow` tool runs JavaScript orchestration. `agent(prompt, options)` supports `label`,
  `phase`, `schema`, `provider`, and `model`; it does not support `agentType`, `effort`, or nested
  `workflow()` calls. The bundle's saved `science-campaign` (round inlined) and `science-round`
  workflows embed each role persona in their prompts and use only the supported options.
- **Mapping rule.** Wherever a skill says `Workflow({name: "science-agent:<X>", args})`, call
  `workflow({name: "<X>", args})` with the same args minus `agentPrefix`, `useAgentTypes`,
  `roundWorkflow`, and `roundScriptPath`. The profile saves the bundle's workflows by name, so the
  script itself never enters your context.
- **Review cards.** Pass `attended: true` while the user is present; leave it out when they ask for an
  unattended or overnight run. The user's autonomy level, which they set on the campaign card, decides
  which gates pause (plan, hypotheses, results, failure). A paused campaign appears to the user as a review
  card. Their decision reaches you as a message that names the review and has already been recorded with
  `sagent review decide`; then call `workflow({name: "science-campaign", args})` with the same args plus
  `resume: {reviewId: "<review id>"}`. Record a decision yourself only when the user states it in chat.

## Non-negotiables

1. Every metric comes from `sagent` state, never from an experiment's self-report.
2. The worker never marks its own work verified. Only `sagent verify` writes verdicts.
3. Never read the sealed holdout, `.sa/private`, or `.sa/ledger` directly.
4. Never edit `.sa/ledger`, `.sa/objects`, `.sa/manifests`, the installed verifier, or a pinned scorer.
5. In an LLM-judged campaign, choices come from the judge; nobody picks by CV. Public LB scores are
   evidence the judge may weigh, noisy and limited. Never substitute synthetic data.
6. Never submit or reveal the holdout without a human token from `sagent approve` in a terminal.
7. Keep failed runs and negative results. Report numbers must resolve from verified state.
8. Stop, mode, outcome, and winner come from `sagent` (`campaign check`, `round close`, `decide`).
   Do not override them with a narrative.

## Domain packs

```bash
sagent domain list --json
sagent -w <ws> domain show --json      # the pack the workspace objective resolves to
```

| Pack | Task types | Run contract | L2 | L5 |
|---|---|---|---|---|
| `predictive` | classification, regression, tabular, timeseries, cv, nlp, llm | metrics, OOF, folds, cv_design | built-in metric table | sealed labels |
| `scored` | packing, optimization | metrics.json + submission.csv | pinned workspace scorer | none |
| `equation` | equation, symbolic_regression | metrics.json + submission.csv (`id,expression`) | pinned scorer | sealed rows via scorer |
| `research` | research | free-form outputs | provenance only | — |

The first three are **metric** packs: one verified number ranks candidates. `research` is a **prompt**
pack (`control: prompt`): there is no scorer; node agents following their prompts judge every result,
and the `research-loop` workflow (skill `science-research`) runs it. The rest of this skill describes
the metric packs.

The objective picks a pack with `problem.domain`; a `research:` block selects `research`; without
either, `task_type: packing` → `scored`, everything else → `predictive`. `evaluation:` is accepted as a domain-neutral alias of `competition:`.

## Which loop

Every experiment or research request runs as a recorded loop. Pick it from the workspace, not from
the wording of the request:

| Workspace (`sagent -w <ws> domain show --json`) | Skill | Loop |
|---|---|---|
| No `.sa/`, or no locked objective | the matching skill's **Intake**, then its loop | — |
| `control: prompt` (research pack) | `science-research` | `research-loop` workflow |
| Kaggle competition objective | `science-agent-kaggle` | `science-campaign` workflow |
| Any other metric pack (predictive, scored, equation) | `science-agent` (this skill) | `science-campaign` workflow |

A folder that already holds hand-run experiments, scripts, or notes but no `.sa/` is still "no
workspace": do Intake (ask the user for the question, or for the competition, metric, target, and
budget), then start the loop. Do not continue the earlier work as untracked shell commands; nothing
outside the ledger is verified or reported.

## Intake

1. `sagent init --workspace <dir> --type <task_type> --json`
2. Write the objective. Templates: `examples/objective.playground.yaml` (predictive),
   `examples/objective.packing.yaml` (scored), `examples/objective.equation.yaml` (equation).
   For a pinned scorer, copy it into the workspace (`examples/equation/scorer.py` → `tools/scorer.py`),
   put its `shasum -a 256` in `metric.recompute_sha256`, then:
   `sagent objective create --file objective.yaml --json && sagent objective lock --json`
3. Data: put inputs in `data/raw/`, then `sagent data freeze --json`; for sealed-holdout packs
   `sagent holdout create --strategy auto --frac 0.2 --seed 42 --json`.
4. `sagent env init --profile <pack env_profile> --json`

Stop at the first failing step and name the exact missing command.

## Experiment documents

Manage the whole modeling lifecycle in five Markdown files in the workspace root (`<ws>/`, next to `.sa/`).
They are what the user reads and edits; `.sa/` stays the record.

| File | Holds | Each entry states |
|---|---|---|
| `experiments.md` | every experiment that ran, and its effect | date, round and run ids, what changed, result against its baseline or parent (delta, seeds, verdict), conclusion: helped, no effect, hurt, or failed |
| `explain.md` | how every experiment that ran works, in plain words, for a reader who knows neither the code nor the technical terms | the question it answers, data processing, model, overall method, what differs from its parent; run ids and settings go at the end of the file |
| `todo.md` | conjectures not run yet, in the order to try them | the conjecture, why it might work, the expected effect, how to test it, where it came from (user, backlog, a bad case) |
| `tobe-submit.md` | what is waiting to be submitted, in upload order | position, run id and file, why it holds that position, what its score will tell, status |
| `badcase.md` | cases that failed offline or online, with the cause | offline or online, run or submission id, the case, the evidence, the cause (confirmed or suspected), the follow-up |

**Set up.** Create the missing files during Intake, or before the first experiment in an existing workspace. Keep
what a file of the same name already says. Notes the project keeps under other names stay where they are; link
to them. If experiments ran before `explain.md` existed, explain them too, as far as their code is still there.
Write entries in the user's language.

**Before choosing what to run**, read them; in `explain.md`, the entries of the experiments you would build on are
enough. Do not repeat what `experiments.md` settled. Raise the ideas the user added to `todo.md` and the
follow-ups in `badcase.md` as candidates for the round.

**Move entries as the work moves:**

1. A conjecture enters `todo.md` before it runs. Proposals the round deferred go there too
   (`sagent -w <ws> hypothesis list --status deferred --json`).
2. When its experiment ends, move it to `experiments.md`, whether it helped, did nothing, or failed, and explain
   the experiment in `explain.md`.
3. A failure goes to `badcase.md`: samples the model gets wrong, a failed or rejected run, a submission that
   errored, or an online score that does not follow the offline one. Look at the evidence before naming a cause,
   and mark a cause nobody tested as suspected. A fix worth trying becomes a `todo.md` entry.
4. A verified run worth submitting joins `tobe-submit.md` at its position. After the upload, take it off the
   queue and add its online score to its `experiments.md` entry. For work without a leaderboard, the file queues
   whatever has to be handed in or pushed.

**Explain each experiment** in `explain.md` so that a reader who knows neither the code, nor statistics, nor the
field's terms understands it on the first read and could retell it. A list of components, terms, and settings can be
correct and still explain nothing.

Open the file with **the basics**, which the entries build on:

1. The task in everyday words, how it is scored, and what a typical score means.
2. The method most experiments share, as a few numbered steps. Follow one sample through them, from input to answer,
   and say so when its numbers are made up.
3. How we tell a real improvement from luck.

Then write one entry per experiment, in the order of `experiments.md`. Start it with the question it answers or the
problem it tries to fix, in a sentence or two, and continue under these three headings:

- **Data processing:** what goes in, what is done to it before the model sees it, and which problem each step solves.
- **Model:** what it looks at, what it answers, how it gets there, and whether we trained it or someone else did.
- **Overall method:** the steps in order, from raw data to the final answer, what was compared with what, and why
  this should work.

How to write it:

- **Say what a thing does and why before you name it**, and leave the name out if the reader does not need it. A term
  explained with other terms is still unexplained. Give each thing one plain name and keep to it.
- **Be concrete.** Use an example, an everyday comparison, or a small number instead of a formula.
- **Answer what the reader would ask next**, such as why this works at all, or how a model too big for the machine
  could run on it.
- **Use short, complete sentences**, in table cells too, and the everyday words of the user's language instead of
  untranslated terms.
- **Keep reference material out of the text.** Hyperparameters, script names, run ids, and a table matching the plain
  names to the terms in the other documents go at the end of the file.

> Too abstract: "Out-of-fold target encoding of `city`, smoothing 20."
>
> Clear: "The model cannot calculate with city names, so we replace each city with the share of its customers who
> cancelled. Three customers say little about a city, so the share of a small city is pulled toward the overall
> average. A customer's own answer never counts toward the number they get; otherwise the model would be reading the
> answer it has to predict."

Simple does not mean vague: write from the code that ran (`runs/<run_id>/code/`), not from the plan, and say where the
two differ. When a part is the same as the parent's, name the parent and explain only the change. Runs that differ only
in seed share one entry. Results stay in `experiments.md`. Before you finish, reread the entry as that reader, and
rewrite every sentence they would have to ask about.

**When to update.** A workflow runs several rounds before it returns, and its subagents do not write these files.
You do, each time it pauses or returns, covering every round since the last update and before you report. At a
paused review, use the gate to pass on the ideas the user picked from `todo.md` (`hint` at `plan`, `added` at
`hypotheses`).

**Limits:**

- Copy numbers from `sagent` output and name the run. Mark hand-run results "not verified" and leaderboard scores
  "public LB, external". When a document and the ledger disagree, the ledger is right: fix the document.
- Offline cases come from a run's out-of-fold predictions (`runs/<run_id>/output/prediction_oof.csv`) and logs,
  never from the sealed holdout.
- The documents hold CV values, so in an LLM-judged campaign `sa-judge` never reads them. Do not quote them in
  its prompt.
- A place in `tobe-submit.md` is not an approval. Every upload still needs the user's `sagent approve` token.

## Campaign (default for "run / continue / improve")

An experiment request is a campaign, not a plan. Start it in the same turn:

```text
Workflow({
  name: "science-agent:science-campaign",
  args: {
    workspace: "<absolute workspace>",
    saBin: "sagent",
    maxRounds: <optional; defaults to objective.budget.max_rounds>,
    controller: "tree",
    selection: "llm",          // default; "code" for the deterministic rules
    roundArgs: {
      maxHypotheses: 3,
      maxRuns: <objective.budget.max_runs_per_round>,
      runTimeoutSec: <60 * objective.budget.max_wall_clock_min_per_run>,
      templatesDir: "<absolute path from `sagent templates-path --json`>",
      bankReport: "python3 tools/bank_report.py --json"   // scored pack only, optional
    }
  }
})
```

If the name is not registered, use `scriptPath: "${CLAUDE_PLUGIN_ROOT}/workflows/science-campaign.js"`
and pass `roundScriptPath: "${CLAUDE_PLUGIN_ROOT}/workflows/science-round.js"` in args.

What the campaign does (all control decisions are `sagent` JSON):

| Step | Command (via the `sa-clerk` agent) | Decides |
|---|---|---|
| Preflight | `doctor`, `campaign begin`, `domain show`, `campaign check` | blocked? already stopped? |
| Plan | `round begin --mode <next_mode> --campaign <id>` | mode: quick (no baseline), debug (failures), full |
| Round | nested `science-round` workflow | candidates, runs, verdicts (evidence only) |
| Close | `round close <id> --tokens-out N` | decision, claims, strict report, stages, outcome, stop rules |
| Wrap-up | `campaign end`, read-only `sa-reporter` summary | — |

Stop rules (`sagent campaign check`): `target_metric`, `max_rounds`, `no_improvement_rounds`,
`consecutive_failed_rounds`, `consecutive_blocked_rounds`, `deadline`, `max_usd`, plus `ledger_tampered` / `objective_not_locked`
(blocking). Report which rule fired.

### Review gates

While the user is present, add `attended: true` to the campaign args: the campaign then pauses at the gates
of the workspace's autonomy level (`sagent campaign autonomy --json`; the user sets it with `--set`):
`auto` none, `checkpoints` hypotheses and failure (the default), `every-stage` all four. The same level
also gates the research loop's plan (`experiments`) and the paper's `outline`; each workflow pauses only on its
own gates. `gates: [...]` names them explicitly instead. Never pass `attended` or gates for an unattended or
benchmark run: a gated round waits for a person. Submission is never a gate; it stays `sagent approve` in a
terminal.

- `plan`: before a round runs, the campaign records its mode, strategy, budget, and work slots with
  `sagent review open --gate plan` and returns `{paused: true, review}`. The user may switch exploit/explore,
  lower `max_runs` or `run_timeout_s` (never above the plan), change `max_hypotheses`, and leave a `hint`
  the scout and proposers read.
- `hypotheses`: after the proposers, the round records the pool with `sagent review open --gate hypotheses`
  (code marks its default selection) and the campaign returns paused without closing the round. Show the
  user `review.proposals` (key, statement, prediction, code_selected) and ask what to run.
- `results`: after verification and before round close, `review.results` lists the verified candidates
  code would choose from (verdict, trust, levels, warnings) and the runs already eliminated. The user may
  exclude candidates, each with a reason; exclusion only removes candidates, and a failed run is never one.
- `failure`: a round that could not start (`scout-blocked`, `no-hypotheses`, `registration-failed`) records
  `review.failure` with the stages it may be retried from and `tune` (the lenses and proposal count a retry
  may change), and the campaign returns paused.

When the user asks about an open review or wants help revising it, answer and record your proposed changes
with `sagent review suggest <review_id> --file -`: for a hypotheses review
`{"items": [{"key", "status"?, "fields"?}], "added": [...], "note"}`, for a failure review
`{"action": "retry"|"skip"|"stop", "from", "hint", "overrides": {"max_hypotheses", "lenses"}, "note"}`, for a
plan review `{"plan": {"strategy", "max_runs", ...}, "hint", "note"}`, for a results review
`{"exclude": [{"run_id", "reason"}], "note"}`. A
suggestion changes nothing; the user accepts it by deciding. Never decide the review or resume the workflow
for a question.

Record the user's decision, never your own preference, in one call:

```bash
sagent -w <ws> review decide <review_id> --file - --json <<'SA_JSON'
{"action": "approve", "items": [{"key": "p1", "status": "approved", "fields": {"statement": "<edited text>"}},
  {"key": "p2", "status": "rejected"}, {"key": "p3", "status": "deferred"}],
 "added": [{"statement": "<the user's own idea>", "falsifiable_prediction": "<...>"}], "note": "<why>"}
SA_JSON
```

A plan review takes `approve` (with optional `plan` changes and `hint`) or `stop`; a hypotheses review takes
`approve` (list every key once; approved plus added fit `max_candidates`) or `stop`; a results review takes
`approve` or `stop` (the round closes either way, with any `exclude` entries left out of the decision); a
failure review takes `retry` (with `from`, an optional `hint` the retried stage reads, and optional
`overrides` from `tune`; lenses need `from` scout or hypotheses), `skip` (end this round and continue), or
`stop`. Then call the same campaign workflow with the same args plus
`resume: {reviewId: "<review_id>"}`: it continues that round instead of beginning a new campaign.
`sagent review list --status open --json` shows what waits. A paused round is never reaped as idle.

### Standing guidance

`sagent guidance show --json` lists the guidance the user adopted and `patterns`: edits the user kept making in
their review decisions (proposals of one lens or design they rejected, a field they kept rewriting, candidates
they excluded for the same warning), each with a proposed line of guidance and the reviews it comes from. When
patterns are listed, mention them to the user; only the user adopts one (`sagent guidance add --pattern <id>
[--text <their wording>]`), writes their own (`guidance add --text`), dismisses a pattern (`guidance dismiss`),
or retires guidance (`guidance retire`). Never run these yourself. Adopted guidance reaches the scout and
proposers through the campaign's briefing and every research-loop node through `research open-round`; it never
changes budgets, selection, or verification.

### Concept familiarity check-ins

When `sa-scout` searches competition metadata, discussions, or public notebooks, it may surface domain quirks
or modeling methods (`unfamiliar_concepts`: `[{concept, impact, stake}]`) that did not come from the user's
objective or notes.

1. **Check prior memory first**: inspect `sagent -w <ws> familiarity show --json` and, when `memoire` MCP tools
   are available, `memory_context` / `memory_search`; pre-record concepts `memoire` already shows the user knows
   with `sagent -w <ws> familiarity add --concept "<name>" --status familiar --note "from memoire" --json`.
2. **Adaptive timing**:
   - **`impact: "direction"`**: in an attended campaign (`hypotheses` gate active), the campaign pauses right
     after `Scout` before running `sa-hypothesis` (`stop.reason === "awaiting-concept-check"`, `conceptCheck`).
     Check in with the user before resuming.
   - **`impact: "method"`**: no extra pause — carried on `review.unfamiliarConcepts` at the `hypotheses` review
     (or `rounds[k].unfamiliar_concepts` when ungated) so you can ask alongside the proposals or round report.
   - **Unattended runs** never pause.
3. **Restrained tone (name and stake only — ask before explaining)**: name **only** the concept and its decision
   bottleneck (`stake` — why choosing the round's modeling path depends on it), then ask whether they are
   familiar with it. Do **not** explain or lecture unprompted; wait until the user asks to unpack it.
4. **Dual persistence & resume**: record their reply in the workspace
   (`sagent -w <ws> familiarity add --concept "<name>" --status <familiar|briefed|unfamiliar> --note "<optional context>" --json`)
   and in `memoire` (`memory_save` for lasting domain familiarity across projects, `memory_note` for
   project-specific alignment). To continue after `awaiting-concept-check`, rerun `science-campaign` with the
   same args plus `resume: {campaignId, roundId, mode, strategy, scout, directionNote}` from `conceptCheck` (it
   reuses the scout report without re-scouting).

## Single round

```bash
sagent -w <ws> round begin --mode <quick|full|debug> --controller tree --json
```

Then `Workflow({name: "science-agent:science-round", args: {workspace, roundId, mode, saBin, templatesDir, ...}})`
and afterwards exactly one close (in an LLM-judged campaign, with the judge's decision):

```bash
sagent -w <ws> round close <round_id> --json                        # selection code
sagent -w <ws> round close <round_id> --judgment-file - --json      # selection llm, judgment on stdin
```

Round graph: scout → hypothesis lenses (3 in full, 1 in quick, a debug proposer in debug) →
select (`hypothesis register --select`: code ranks the pool, the rest become backlog) → per-candidate
engineer → verifier (`verify runs`, one `--rerun` when code flags it suspicious) → at most one repair as
a child run → re-verify. Packs with several seeds screen every candidate on one seed, `round promote`
picks the best, and `run confirm` runs its remaining seeds. An L3 statistician runs only on an anomaly.

If the Workflow tool is unavailable, say so and run a quick round by hand; never fake fan-out.

## Reading results

- `sagent campaign check --json`: stop rules, next mode, controller actions, compact briefing.
- `sagent round status --round <id> --json`: stages and outcome.
- `sagent state briefing --json`, `sagent search curve --json`, `sagent claim audit --json`.

## Reporting to the user

1. What ran: campaign id, domain, rounds with mode and outcome.
2. Best verified result with seeds and trust, vs baseline.
3. Failures, negative results, dropped candidates.
4. Uncertainty: warnings, single seeds, holdout not revealed, disputed claims.
5. Cost: wall/CPU and recorded token cost; "not recorded" if missing.
6. Why it stopped (the fired rule) and the next action.
7. Report paths.
