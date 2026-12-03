# REO — the Refinement, Efficiency and Optimization loop

REO is a general refinement, efficiency, and optimization loop applicable to any function or system: first identify
the function, its flow, and its purpose, then refine it to become more efficient, stable, and consistent at delivering
on that purpose — calculating the objective ceiling where one exists rather than guessing.

REO is one discipline for any function: a pipeline, a reader, a prompt, a model server, a build, a person's routine.
It never starts by changing anything. It identifies, measures, classifies every loss, calculates how good the function
could be, and then says the one move that fits where the function stands.

## 1. IDENTIFY — the card

No function is measured before it has a card (`templates/card.json`):

| Field | What it says |
| --- | --- |
| `function` | where it lives (a file and symbol, a service, a procedure) |
| `purpose` | ONE sentence: what it delivers, to whom. This is what REO optimizes, and nothing else. |
| `flow` | A → each step → B, as it really runs |
| `delivers` | the DELIVERY score: the share of the sample for which it delivered its purpose (0..1) |
| `efficiency` | what one delivery costs (time, tokens, credits, bytes, a person's touches), lower is better |
| `stability` | what "the same input gives the same outcome" means here, and how it is checked |
| `guards` | what must never get worse while refining (fidelity, safety, the house's laws) |
| `sample` | the fixed set of real inputs every turn is measured on, and how it is chosen |
| `classes` | every cause of loss the probe can report, each in one class (§2) |
| `ceiling` | how the best reachable score is calculated (§3), or why none can be |
| `cost` | what one turn spends, and so who may start it (§6) |

Its probe is one of three: a command (`run`) that prints the line below; a probe the platform it lives in carries
(`native`, by name); or `"recorded": true`, a turn measured by whoever takes it, with their own tools, and recorded
with HOW it was measured. Whichever it is, it measures the REAL function on the sample (never a mock, a stand-in or a
guess). A command prints, last:

```
REO {"score": 0.52, "of": 276, "unit": "company sites read", "causes": {"walled": 31, "dead:no-such-address": 40}, "cost": {"ms per site": 1229}}
```

## 2. CLASSIFY — every loss to one cause, every cause to one class

| Class | Meaning | What can move it |
| --- | --- | --- |
| `ours` | inside the function's control | a refinement |
| `world` | outside it: the input does not exist, refuses, or physics bounds it | only an EXTERNAL move: a different input, source or approach |
| `rule` | excluded by our own law (a wall we respect, a list we never write to) | only the operator, by changing the rule |
| `unsplit` | one cause hiding several | SPLIT it first; nothing is refined on an unsplit cause |

A cause the probe reports that the card does not class is `unknown`, counted as ours (nothing is called perfect out of
ignorance), and the first move is to CLASSIFY it. A cause is classed by what the cases behind it ARE, read in the
turn's own output, never by what would make the number look better.

## 3. THE CEILING — "perfect", calculated

For DELIVERY: **ceiling = 1 − (world + rule losses) / of.** It is the best this function could do on this input under
these rules. The **gap** = ceiling − score = every loss still ours (with unknown and unsplit). The gap is the work.

For EFFICIENCY, a ceiling exists only where a bound can be derived from first principles, and the card shows the
derivation: decode speed ≤ memory bandwidth ÷ bytes read per token; a pipeline's time ≥ its critical path; a request ≥
its round trips. Where none can be derived, `efficiency.ceiling` is `null`, with why.

For STABILITY: the same input gives the same outcome. **Noise** = the spread of the score across repeated turns on the
same sample (`--repeat 2` or more). A move smaller than the noise is not a move.

A function is **AT ITS CEILING** when its gap is no larger than the noise (and never less than half a point) and no
cause is unsplit or unknown. It is **PERFECT** when delivery is at its ceiling, its efficiency is at a calculated
ceiling, and its noise is under half a point. Nothing else may be called perfect. A function with no calculable ceiling
is never called perfect: it is navigated by its trend, and that is said.

## 4. THE COMPASS — the state and the one move

Every turn ends in one state, checked in this order:

| State | When | The move |
| --- | --- | --- |
| UNMEASURED | no turn yet | MEASURE: one turn, then `--repeat 2` for its noise |
| BROKEN | the last turn printed no REO line | REPAIR THE PROBE |
| EMPTY | the sample held nothing | MEASURE once there is something to measure: an empty sample is no result |
| UNKNOWN CAUSES | a cause with no class | CLASSIFY it from its cases |
| UNSPLIT | the largest loss is an unsplit cause | SPLIT it, then measure again |
| UNSTABLE | the noise is larger than the gap | STABILIZE: make the same input give the same outcome |
| PERFECT | §3 | WATCH: a turn on cadence, for regressions only |
| AT CEILING | §3, efficiency not | ACCELERATE: refine the cost of one delivery |
| CONVERGED | three turns on the same probe without a move beyond the noise, gap still open | CHANGE PERSPECTIVE: another approach, another model's review, research outside; more of the same effort will not move it |
| OPEN | anything else | REFINE the largest loss that is ours |

## 5. THE RULES

1. Identify before measuring; measure before changing.
2. The real function on real data. No mock, no stand-in, no estimate in place of a turn.
3. A turn compares only with turns on the same sample and the same probe. A changed probe starts a new line.
4. One cause per refinement, the smallest change that removes it.
5. Keep a change only when delivery rose (or cost fell) by more than the noise and no guard got worse. Otherwise take
   it back and record why: a refinement that did not move the number is knowledge.
6. Never move the number by changing the sample, the probe or a class.
7. A `rule` loss is a choice: only the operator changes the rule behind it.
8. Respect the world: what refuses an automated reader is counted, never got around.
9. Every turn is kept for good, failed ones included.
10. A ceiling is calculated and shown; "perfect" is measured, never asserted.
11. When converged, change the perspective, not the effort.
12. The cost class says who starts a turn (§6), and the operator's own limits come first.

## 6. WHO STARTS A TURN

| Cost | A turn spends | Started by |
| --- | --- | --- |
| `free` | records already there, read only | any agent |
| `network` | public pages, no account, no credit | any agent |
| `model` | a model the operator serves | the operator's yes |
| `gpu` | a second model, or a long run on the card | the operator's yes |
| `credits` | a paid service | the operator's yes |

## 7. THE SWEEP — sending agents around

An agent sent to a system maps and measures; it never refines in a sweep:

1. List the system's functions that take something from A to B.
2. For each without a card, write the card's purpose, flow and measures, and what its probe would be.
3. For each card it may run (free, network), run a turn and report the compass.
4. Name the steps still done by hand every time that a rule could do: automation missing is a finding.

The refinement is its own turn, one cause at a time, by whoever takes it up.
