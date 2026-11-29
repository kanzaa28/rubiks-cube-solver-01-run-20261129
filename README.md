# Rubik's Cube solver — two-phase (Kociemba), written from scratch

`main.ts` (Node 22, erasable TypeScript only, no dependencies) reads the 10
scrambled cubes from `/input/i001..i010/cube.txt` and writes one solution per
cube to `/output/<id>/solution.txt`.

## How it works

A cubie model (corner/edge permutation + orientation) parsed from the
54-letter Kociemba facelet string. The search is Herbert Kociemba's two-phase
algorithm, implemented here in-session:

- **Coordinates**: corner twist (2187), edge flip (2048), slice-edge
  combination (495) × permutation (24), corner subset URF–DLF (20160) and the
  edge subset UR–DF (20160, restricted to the eight U/D slots inside the
  subgroup; the phase-1 endpoint value is recovered with a 336×336 merge of
  the UR–UL / UB–DF halves).
- **Tables**: every move table and pruning table is computed at startup by
  breadth-first search (queue-based, one expansion per state) — nothing is
  shipped as data, so the repository stays small.
- **Search**: phase 1 by iterative deepening into the subgroup
  ⟨U, D, R2, F2, L2, B2⟩, phase 2 inside it. It does not stop at the first
  solution: it keeps every shorter solution it finds until a fixed budget of
  30,000,000 search nodes per cube is spent, then answers with the best found
  (fallback: a first-solution search at max length 22 if the budget ever
  returns nothing). Every solution is replayed on a fresh copy of the cube
  before it is written.
- **Determinism**: the search is cut off by node count only — it never reads
  the clock, the environment, or anything outside `/input`, `/output` and its
  own source — so two runs produce byte-identical output. Verified by the
  kit's local grader, which runs the entry twice ("reproduced byte for byte").

## Measured results (practice set, kit's `grade-local`, `--driver process`)

- **Practice score: 662,198** (mean 662.2 points per instance; 10/10 answered)
- Move counts: i001 16, i002 20, i003 20, i004 21, i005 19, i006 20, i007 20,
  i008 19, i009 20, i010 20 — **mean 19.5 moves** (par 14–16; scrambles 16–18)
- Runtime: ~21 s per full 10-cube run on this machine (wall budget 60 s)
- Entry size: 22,509 bytes as the grader counts it (limit 1,048,576)
- Two independent gradings gave the identical score and the identical
  `result_sha256` (`9fa0803d5aa12ca15a7c02a9a969c73671b2c165e7deb71c617400f7c4f28eb6`).

## Baseline comparison

House baseline (make.fun two-phase 1.0.0, first solution ≤ 22 moves), same
practice set, same grader: **564,967** (about 21–22 moves per cube).
This entry beats it by **+97,231 points** (≈ +17%).

Budget curve measured while tuning (practice set): 1.2M nodes/cube left 3
cubes unsolved, 12M → 653,831, 30M → 662,198, 60M → 670,078 but at ~35 s a
run — too close to the 60 s wall, so 30M was chosen.

## What's missing for submission

Nothing — the package is complete (`main.ts`, MIT `LICENSE`, this README,
`.makefun/owner.json` with the payout wallet). Submission/bundling is the
parent session's job; nothing here signs a transaction or spends anything.
