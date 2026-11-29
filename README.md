# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/HendrikSutisna/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/HendrikSutisna/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

Entry for the [make.fun bounty "Build the best Rubik's Cube solver, 29 November 2026"](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129).

`main.ts` (Node 22, no dependencies, no network at runtime) solves ten cubes
in one run with Kociemba's two-phase algorithm, written from scratch in this
session: cubie coordinates (twist, flip, slice, corner and edge permutations),
breadth-first pruning tables, and a deterministic depth-first search that
iterates the phase-1 length upward and, for each phase-1 prefix, the phase-2
length upward, so the first solution found is short and the search keeps
improving it while its node budget lasts. The search is budgeted by nodes,
never by the wall clock, so two runs produce byte-identical output.

Practice set (10 cubes, par 14–16): 16, 21, 20, 21, 19, 20, 20, 19, 20, 21
moves — score 653,831, above the house two-phase baseline's 564,967. Whole
set runs in about 16 seconds, inside the 60-second limit.

Run it:

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
