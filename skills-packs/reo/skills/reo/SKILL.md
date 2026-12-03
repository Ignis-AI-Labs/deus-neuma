---
name: reo
description: >-
  THE REO LOOP — Refinement, Efficiency and Optimization for any function of the house (a pipeline, an outreach
  plan, a routine, a seat's own work). Identify the function (its purpose, its flow), measure it on the house's
  real records, put every loss to one cause and one class, calculate how good it could be (its ceiling —
  "perfect" is calculated, never claimed), and take the one move the compass gives. Use it to find what keeps
  failing, what is slow or costly, what is unsteady, what is still done by hand, or to know when something is as
  good as it can get. Triggers: "REO", "refine", "optimize", "why does this keep failing", "is this as good as
  it gets", "where are we losing", "sweep".
category: refinement
version: 0.1.0
metadata:
  format: neuma-native
---

# REO — Refinement, Efficiency, Optimization

The law is `REO.md`, shipped beside this skill: read it whole the first time in a chat. In short: nothing is changed
before it is measured, nothing is measured before it is identified, every loss has one cause and every cause one class
(`ours` — the house can fix it; `world` — outside the house; `rule` — the house's own law excludes it; `unsplit` — one
cause hiding several), and a function is perfect only when what is still ours is no larger than the noise.

Your tools (the first time in a chat, reach each by its exact name with `system/tool_search`, e.g. `reo/reo_board`):

| Tool | What it does |
| --- | --- |
| `reo_board` | every card of the house: its state and its one move |
| `reo_next {id}` | one card whole, and its compass |
| `reo_turn {id}` | a turn of a card whose probe Neuma carries (native), on the house's own records |
| `reo_record {id, score, of, causes, how, version?, cost?}` | a turn YOU measured, with your own tools, on a card marked `recorded` |
| `reo_card {card}` | identify a function: file its card |

## board — where the house stands

`reo_board`. Report each card's state and move as it says. Start where the move is clearest.

## map — identify a function (REO.md §1)

Read how the function really runs (its records, its steps, who it serves) before writing anything. Then `reo_card` with:
`id`, `function` (where it lives), `purpose` (ONE sentence: what it delivers, to whom — the only thing REO optimizes),
`flow` (A → each step → B), `delivers` ({unit, score}: what one delivery is, and what share of the sample the score
counts), `stability`, `guards` (what must never get worse), `sample` (the fixed real set every turn measures), `classes`
(each cause of loss you foresee → ours | world | rule | unsplit), `ceiling` ({from: "losses"} — 1 − (world + rule) / of
— or {from: "value", value} when the losses do not partition the sample, always with its `derivation`), `cost` (free |
network | model | gpu | credits), and its probe: `"recorded": true` (you measure it and record each turn) or a `native`
probe Neuma carries. A function you cannot measure yet is filed `"candidate": true` with id, function, purpose and cost.

## turn — measure

A native card: `reo_turn {id}`. A recorded card: measure the real thing on its sample with your own tools (read the
records, count, time), then `reo_record` with the score, how many it was measured on, every loss by its cause, and HOW
you measured, so another reader can check it. Never estimate in place of measuring; never record what you did not
count. The first time, take the turn twice: the noise is what tells a real move from chance.

## next — the compass, and the one move

`reo_next {id}`. Do the move it names:

| State | The move |
| --- | --- |
| UNMEASURED | MEASURE |
| EMPTY | MEASURE once the sample holds something: an empty sample is no result |
| UNKNOWN CAUSES | CLASSIFY each from its real cases (file the card again with the class) |
| UNSPLIT | SPLIT the cause into what it hides, file the card again (with `probeVersion` one higher), measure again |
| UNSTABLE | STABILIZE: make the same input give the same outcome before refining |
| OPEN | REFINE the largest loss that is ours |
| CONVERGED | CHANGE PERSPECTIVE: three versions moved nothing — another approach, another member's view, research outside |
| AT CEILING | ACCELERATE the cost of one delivery, or WATCH |
| PERFECT | WATCH: a turn now and then, for regressions only |

## refine — one refinement

Refine what is yours to change: your own work, your plan, your words, your seat's process. A refinement of the
platform's code, of another seat's work or of a house rule is reported, not made: say the card, the cause, its cases and
the smallest change that would remove it, to the operator (or the seat that owns it), and stop there.

1. `reo_next`: the state is OPEN (or AT CEILING for a cost). Otherwise do the move it gives.
2. Look at the real cases behind the cause before deciding anything.
3. Make the ONE smallest change that removes that cause.
4. Turn again on the same sample (`version`: name the new version). Keep the change only if the score rose, or the cost
   fell, by more than the noise, and no guard got worse; otherwise undo it. Say the turn before and after either way.

## sweep — send yourself around a part of the house (REO.md §7)

Map and measure; never refine in a sweep. List the part's functions that take something from A to B; file a card or a
candidate for each that has none; turn every card you may; name every step still done by hand every time that a rule
could do. Report one table: function · purpose · card · state · move.

## Always

- Never move the number by changing the sample, the measure or a class. Never refine two causes in one change.
- A `rule` loss is the operator's to change. What the world refuses is counted, never got around.
- Say "perfect" only when the compass says PERFECT. A function with no calculable ceiling is never perfect.
- A turn that spends the model, the GPU or credits is the operator's alone.
