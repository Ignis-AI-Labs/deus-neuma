# reo — skill pack

The REO loop (Refinement, Efficiency, Optimization) for the house's beings: any function of the house identified on a
card (its purpose, its flow), measured on the house's own records, every loss put to one cause and one class, its
ceiling calculated, and the one next move named by the compass.

## Contents

| Skill | Summon | What it drives |
|-------|--------|----------------|
| `reo` | `/reo` (or self-summoned via `use_skill`) | board · map · turn · next · refine · sweep, through the REO tools |

`REO.md` beside the skill is the loop's law, shipped whole.

## Requirements

The skill is the playbook; the capability lives in the platform, and ships with the NEUMA backend:

- `reo_board`, `reo_next`, `reo_turn`, `reo_record`, `reo_card` (tools, `backend/services/reo/reo-being-tools.js`)
- the REO engine (`backend/services/reo/reo-shape.js`) and the probes Neuma carries (`reo-probes.js`: `sales-review`)
- the house's cards and turns, kept for good in the house's own folder (`<house>/reo/`)

## Install

Nothing to do: the backend seeds every shipped pack into the machine's skill root at boot.
