# makefun-rubiks-cube-solver-01-run-20261129

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/marketzredcuy/makefun-rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/marketzredcuy/makefun-rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver, 29 November 2026" bounty. One program answers all 10 cubes of a set in a single run, in at most 60 seconds, with solutions of 16–20 moves on the practice set (estimated practice score ~694,000 of 1,000,000).

## How it works

Herbert Kociemba's two-phase algorithm, implemented from scratch in plain JavaScript (Node 22, no dependencies, no network):

- **Cubie model** — corners and edges with permutations and orientations, parsed from the 54-letter Kociemba facelet string.
- **Coordinates and pruning tables** — twist (2,187), flip (2,048), slice edges (495 combinations), corner and edge permutation coordinates (20,160 each), all built at startup by breadth-first search from the solved state. Phase 1 drives the cube into the subgroup `<U, D, R2, F2, L2, B2>`; phase 2 finishes inside it.
- **Deterministic search** — iterative-deepening DFS in both phases, driven by a fixed node budget (5,000,000 search nodes per view), never by the clock, so two runs write identical bytes.
- **Four views** — the solver tries three choices of which face pair is U/D (whole-cube rotations, with colours renamed so the solved state stays the identity) plus the inverse cube, and keeps the shortest solution found. Every mapped-back solution is verified to actually solve the original cube before it is kept.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
# writes out/i001/solution.txt ... out/i010/solution.txt
```

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
