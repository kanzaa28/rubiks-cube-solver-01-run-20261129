// Rubik's Cube solver — my own two-phase (Kociemba) implementation, written in-session.
// Reads 10 facelet strings from /input/i001..i010/cube.txt and writes one solution
// per cube to /output/<id>/solution.txt. Deterministic: every search is cut off by a
// fixed node budget, never by the clock; the same input always yields the same bytes.
// Node 22, erasable TypeScript only (plain JS with type annotations stripped).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cubie model
// Faces U,R,F,D,L,B (indices 0..5). A cube is corner perm/orientation (8) and edge
// perm/orientation (12). Facelet strings are Kociemba order: U,R,F,D,L,B, 9 each.
const FACES = 'URFDLB';
const FACE_IDX = (ch) => FACES.indexOf(ch);
const fpos = (face, n) => 9 * FACE_IDX(face) + n - 1;
// Corner slots URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB; edge slots UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR.
const CORNER_FACELET = [
  [fpos('U', 9), fpos('R', 1), fpos('F', 3)], [fpos('U', 7), fpos('F', 1), fpos('L', 3)],
  [fpos('U', 1), fpos('L', 1), fpos('B', 3)], [fpos('U', 3), fpos('B', 1), fpos('R', 3)],
  [fpos('D', 3), fpos('F', 9), fpos('R', 7)], [fpos('D', 1), fpos('L', 9), fpos('F', 7)],
  [fpos('D', 7), fpos('B', 9), fpos('L', 7)], [fpos('D', 9), fpos('R', 9), fpos('B', 7)],
];
const EDGE_FACELET = [
  [fpos('U', 6), fpos('R', 2)], [fpos('U', 8), fpos('F', 2)], [fpos('U', 4), fpos('L', 2)], [fpos('U', 2), fpos('B', 2)],
  [fpos('D', 6), fpos('R', 8)], [fpos('D', 2), fpos('F', 8)], [fpos('D', 4), fpos('L', 8)], [fpos('D', 8), fpos('B', 8)],
  [fpos('F', 6), fpos('R', 4)], [fpos('F', 4), fpos('L', 6)], [fpos('B', 6), fpos('L', 4)], [fpos('B', 4), fpos('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six clockwise face turns as cubie permutations + orientation deltas.
// (The subject's own move definition: a turn permutes the cubies that live on the
// face and twists/flips them as the face rotates; U and D turns change no orientation.)
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

function applyFace(cube, face) {
  const m = BASIC[face];
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = cube.cp[from]; co[to] = (cube.co[from] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = cube.ep[from]; eo[to] = (cube.eo[from] + m.eo[to]) % 2; }
  cube.cp = cp; cube.co = co; cube.ep = ep; cube.eo = eo;
}
function applyMove(cube, move) { // move = face*3 + power (0 quarter, 1 half, 2 counter-quarter)
  const face = (move / 3) | 0;
  const times = (move % 3) + 1;
  for (let k = 0; k < times; k++) applyFace(cube, face);
}
function solvedCube() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function isSolved(cube) {
  for (let i = 0; i < 8; i++) if (cube.cp[i] !== i || cube.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (cube.ep[i] !== i || cube.eo[i] !== 0) return false;
  return true;
}
function faceletsOf(cube) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + cube.co[i]) % 3]] = CORNER_COLOR[cube.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + cube.eo[i]) % 2]] = EDGE_COLOR[cube.ep[i]][n];
  return out.join('');
}
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set(); const seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  if (faceletsOf(c) !== s) return null;
  return c;
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- coordinates
// A coordinate is a bijection between a small aspect of the cube and an integer.
// Twist: corner orientations as a base-3 number over the first 7 corners (2187).
// Flip: edge orientations as a base-2 number over the first 11 edges (2048).
// A permutation coordinate for a subset of pieces: the combination rank of the
// positions the subset occupies (a) times k! plus the Lehmer code of the order
// the subset pieces appear in (b). Any consistent bijection works: the move
// tables are built by set -> turn -> get, so only set/get being inverses matters.
const CNK = (() => {
  const t = [];
  for (let n = 0; n <= 12; n++) { t[n] = []; for (let k = 0; k <= 12; k++) t[n][k] = 0; }
  for (let n = 0; n <= 12; n++) { t[n][0] = 1; t[n][n] = 1; for (let k = 1; k < n; k++) t[n][k] = t[n - 1][k - 1] + t[n - 1][k]; }
  return t;
})();
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

// Decode a permutation coordinate into the positions its subset occupies
// (among the first S slots) and the order the subset pieces appear in.
function subsetParts(start, end, S, index) {
  const k = end - start + 1;
  const maxB = FACT[k];
  let b = index % maxB; let a = (index / maxB) | 0;
  const pos = new Array(k);
  let rem = a;
  for (let i = k - 1; i >= 0; i--) {
    let p = i;
    while (CNK[p + 1][i + 1] <= rem) p++;
    pos[i] = p; rem -= CNK[p][i + 1];
  }
  const rest = []; for (let v = start; v <= end; v++) rest.push(v);
  const order = new Array(k);
  for (let i = 0; i < k; i++) { const d = FACT[k - 1 - i]; const ix = (b / d) | 0; b %= d; order[i] = rest.splice(ix, 1)[0]; }
  return { pos, order };
}

function permCoord(corners, start, end, slots) {
  const N = corners ? 8 : 12;
  const k = end - start + 1;
  const name = corners ? 'cp' : 'ep';
  const maxB = FACT[k];
  const S = slots ?? N;
  // Pieces that belong in the considered slots but are not in this subset:
  // for edges with S=8 those are pieces 6,7; for S=12 there are none besides
  // the subset itself. Pieces outside the slots fill the remaining positions.
  const slotOthers = [];
  for (let v = 0; v < S; v++) if (v < start || v > end) slotOthers.push(v);
  const outside = [];
  for (let v = S; v < N; v++) outside.push(v);
  return {
    size: CNK[S][k] * maxB,
    get(cube) {
      const perm = cube[name];
      const pos = []; const order = [];
      for (let p = 0; p < S; p++) if (perm[p] >= start && perm[p] <= end) { pos.push(p); order.push(perm[p]); }
      let a = 0;
      for (let i = 0; i < k; i++) a += CNK[pos[i]][i + 1];
      let b = 0;
      const rest = []; for (let v = start; v <= end; v++) rest.push(v);
      for (let i = 0; i < k; i++) { const ix = rest.indexOf(order[i]); b = b * (k - i) + ix; rest.splice(ix, 1); }
      return a * maxB + b;
    },
    set(cube, index) {
      const perm = cube[name];
      let b = index % maxB; let a = (index / maxB) | 0;
      const pos = new Array(k);
      let rem = a;
      for (let i = k - 1; i >= 0; i--) {
        let p = i;
        while (CNK[p + 1][i + 1] <= rem) p++;
        pos[i] = p; rem -= CNK[p][i + 1];
      }
      const rest = []; for (let v = start; v <= end; v++) rest.push(v);
      const order = new Array(k);
      for (let i = 0; i < k; i++) { const d = FACT[k - 1 - i]; const ix = (b / d) | 0; b %= d; order[i] = rest.splice(ix, 1)[0]; }
      for (let i = 0; i < N; i++) perm[i] = -1;
      for (let i = 0; i < k; i++) perm[pos[i]] = order[i];
      let ai = 0;
      for (let i = 0; i < S; i++) if (perm[i] === -1) perm[i] = slotOthers[ai++];
      ai = 0;
      for (let i = S; i < N; i++) if (perm[i] === -1) perm[i] = outside[ai++];
      return cube;
    },
  };
}
const twistCoord = {
  size: 2187,
  get(cube) { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + cube.co[i]; return v; },
  set(cube, v) {
    let parity = 0;
    for (let i = 6; i >= 0; i--) { const o = v % 3; v = (v / 3) | 0; cube.co[i] = o; parity += o; }
    cube.co[7] = (3 - (parity % 3)) % 3;
    return cube;
  },
};
const flipCoord = {
  size: 2048,
  get(cube) { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + cube.eo[i]; return v; },
  set(cube, v) {
    let parity = 0;
    for (let i = 10; i >= 0; i--) { const o = v % 2; v = (v / 2) | 0; cube.eo[i] = o; parity += o; }
    cube.eo[11] = (2 - (parity % 2)) % 2;
    return cube;
  },
};
// Coordinates used by the search:
//   twist 2187, flip 2048, sliceEdges FR..BR (edges 8..11): 495 combos x 24 perms = 11880
//   URF..DLF corners 0..5: C(8,6)*720 = 20160; UR..DF edges 0..5: C(12,6)*720 = 20160
const COORD_FRtoBR = permCoord(false, 8, 11);
const COORD_URFtoDLF = permCoord(true, 0, 5);
// UR..DF (edges 0..5) as a phase-2 coordinate: inside the subgroup those six
// edges live only in the eight U/D slots, so the combination is over 8 slots:
// C(8,6)*720 = 20160. The full 12-slot index would be 665280 and is useless.
const COORD_URtoDF = permCoord(false, 0, 5, 8);
// The two halves of UR..DF, tracked along the phase-1 path with full 12-slot
// move tables (1320 each); at a subgroup endpoint their values are < 336 and
// the merge table below combines them into the restricted URtoDF coordinate.
const COORD_URtoUL = permCoord(false, 0, 2);
const COORD_UBtoDF = permCoord(false, 3, 5);
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_FRBR = 11880;
const N_URF = 20160, N_URDF = 20160;
// In the G1 subgroup the four slice edges occupy positions 8..11; their combination
// rank under my numbering is C(8,1)+C(9,2)+C(10,3)+C(11,4) = 494.
const SLICE_HOME = 494;

function cornerParity(cube) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- move tables
// For each coordinate, table[coord*18 + move] = coordinate after the move.
// Built by setting a cube to the coordinate value, turning one face repeatedly
// (quarter, half, counter-quarter) and reading the coordinate back.
function buildMoveTable(coord) {
  const table = new Int32Array(coord.size * 18);
  for (let i = 0; i < coord.size; i++) {
    const cube = solvedCube();
    coord.set(cube, i);
    for (let face = 0; face < 6; face++) {
      for (let p = 0; p < 3; p++) {
        applyFace(cube, face);
        table[i * 18 + face * 3 + p] = coord.get(cube);
      }
      applyFace(cube, face); // fourth turn restores the face
    }
  }
  return table;
}

// ---------------------------------------------------------------- pruning tables
// Breadth-first depth tables over pairs of coordinates, built with a queue so
// each state is expanded once. A depth table entry is a lower bound on the
// moves still needed, and the search prunes whenever the bound exceeds the
// moves left. Phase 1: (flip,slice) and (twist,slice). Phase 2, inside the
// subgroup: (URtoDF,slicePerm,parity) and (URFtoDLF,slicePerm,parity).
function bfsPrune(size, start, expand) {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  dist[start] = 0; queue[0] = start;
  let head = 0, tail = 1;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur];
    expand(cur, (nxt) => {
      if (dist[nxt] === 255) { dist[nxt] = d + 1; queue[tail++] = nxt; }
    });
  }
  return dist;
}

const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // U,U2,U',R2,F2,D,D2,D',L2,B2
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// Moves allowed after a move of face `last` (6 = start): no face twice in a
// row, and opposite faces only in the fixed order U-then-D, R-then-L, F-then-B.
const NEXT1 = [];
const NEXT2 = [];
for (let last = 0; last < 7; last++) {
  const a = []; const b = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) a.push(face * 3 + p);
    }
  }
  for (const m of MOVES2) if (last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)) b.push(m);
  NEXT1.push(Int8Array.from(a)); NEXT2.push(Int8Array.from(b));
}

let T = null;
function initTables() {
  if (T) return T;
  const twistMove = buildMoveTable(twistCoord);
  const flipMove = buildMoveTable(flipCoord);
  const frbrMove = buildMoveTable(COORD_FRtoBR);
  const urfMove = buildMoveTable(COORD_URFtoDLF);
  // Restricted URtoDF move table: only the ten subgroup moves keep the six
  // edges inside the U/D slots, so only those entries are built (each from a
  // freshly set cube); the other entries stay 0 and are never read.
  const urdfMove = new Int32Array(N_URDF * 18);
  for (let i = 0; i < N_URDF; i++) {
    for (const m of MOVES2) {
      const cube = solvedCube();
      COORD_URtoDF.set(cube, i);
      applyMove(cube, m);
      urdfMove[i * 18 + m] = COORD_URtoDF.get(cube);
    }
  }
  // Halves of URtoDF for the merge: full 12-slot move tables, tracked along
  // the phase-1 path. Merge table: restricted (336 x 336) -> restricted URtoDF.
  const urtoulMove = buildMoveTable(COORD_URtoUL);
  const ubtodfMove = buildMoveTable(COORD_UBtoDF);
  const merge = new Int32Array(336 * 336);
  for (let x = 0; x < 336; x++) {
    const px = subsetParts(0, 2, 8, x);
    for (let y = 0; y < 336; y++) {
      const py = subsetParts(3, 5, 8, y);
      const ep = new Array(12).fill(-1);
      let ok = true;
      for (let i = 0; i < 3; i++) { if (ep[px.pos[i]] !== -1) { ok = false; break; } ep[px.pos[i]] = px.order[i]; }
      if (ok) for (let i = 0; i < 3; i++) { if (ep[py.pos[i]] !== -1) { ok = false; break; } ep[py.pos[i]] = py.order[i]; }
      if (!ok) { merge[x * 336 + y] = -1; continue; }
      const rest = [6, 7]; let ri = 0;
      for (let i = 0; i < 8; i++) if (ep[i] === -1) ep[i] = rest[ri++];
      for (let i = 8; i < 12; i++) ep[i] = i;
      const c = solvedCube(); c.ep = ep;
      merge[x * 336 + y] = COORD_URtoDF.get(c);
    }
  }
  // Slice-only move table: the combination part of FRtoBR after a move depends
  // only on the combination before it, so a representative with perm 0 suffices.
  const sliceMove = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = (frbrMove[(s * 24) * 18 + m] / 24) | 0;
  // The solved slice combination is SLICE_HOME (494), not 0, under my
  // combination ranking — so both phase-1 tables are rooted at slice 494.
  const sliceFlip = bfsPrune(N_FLIP * N_SLICE, SLICE_HOME, (cur, visit) => {
    const flip = (cur / N_SLICE) | 0; const slice = cur % N_SLICE;
    for (let m = 0; m < 18; m++) visit(flipMove[flip * 18 + m] * N_SLICE + sliceMove[slice * 18 + m]);
  });
  const sliceTwist = bfsPrune(N_TWIST * N_SLICE, SLICE_HOME, (cur, visit) => {
    const twist = (cur / N_SLICE) | 0; const slice = cur % N_SLICE;
    for (let m = 0; m < 18; m++) visit(twistMove[twist * 18 + m] * N_SLICE + sliceMove[slice * 18 + m]);
  });
  // Phase-2 tables. A state is (coord, slicePerm 0..23, corner parity). The
  // slice perm after a phase-2 move depends only on the perm before it, so the
  // representative FRtoBR value SLICE_HOME*24 + perm is used.
  const buildPhase2 = (coordMove) => bfsPrune(N_URF * 24 * 2, 0, (cur, visit) => {
    const parity = cur % 2; const rest = (cur / 2) | 0;
    const slice = rest % 24; const coord = (rest / 24) | 0;
    for (const m of MOVES2) {
      const nc = coordMove[coord * 18 + m];
      const ns = frbrMove[(SLICE_HOME * 24 + slice) * 18 + m] % 24;
      const np = parity ^ ((m % 3) === 1 ? 0 : 1);
      visit((nc * 24 + ns) * 2 + np);
    }
  });
  const ph2URF = buildPhase2(urfMove);
  const ph2URDF = buildPhase2(urdfMove);
  T = { twistMove, flipMove, frbrMove, urfMove, urdfMove, sliceMove, sliceFlip, sliceTwist, ph2URF, ph2URDF, urtoulMove, ubtodfMove, merge };
  return T;
}

// ---------------------------------------------------------------- the search
// Two-phase IDA*: phase 1 searches (iterative deepening) for a sequence that
// lands in the subgroup (all orientations fixed, slice edges in the slice);
// phase 2 then solves inside the subgroup. The search keeps every shorter
// solution it finds until its fixed node budget is spent, so the answer is the
// best solution found within a deterministic amount of work.
function solveCube(cube, nodeBudget, maxLen) {
  const t = initTables();
  const flip0 = flipCoord.get(cube);
  const twist0 = twistCoord.get(cube);
  const frbr0 = COORD_FRtoBR.get(cube);
  const slice0 = (frbr0 / 24) | 0;
  const urf0 = COORD_URFtoDLF.get(cube);
  const urtoul0 = COORD_URtoUL.get(cube);
  const ubtodf0 = COORD_UBtoDF.get(cube);
  const parity0 = cornerParity(cube);
  const path = new Int8Array(48);
  let best = null;
  let bestLen = maxLen + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip, twist, slice) => {
    const a = t.sliceFlip[flip * N_SLICE + slice];
    const b = t.sliceTwist[twist * N_SLICE + slice];
    return a > b ? a : b;
  };
  const dist2 = (urdf, urf, frbr, parity) => {
    const sp = frbr % 24;
    const a = t.ph2URDF[(urdf * 24 + sp) * 2 + parity];
    const b = t.ph2URF[(urf * 24 + sp) * 2 + parity];
    return a > b ? a : b;
  };

  function phase2(depth, togo, urdf, urf, frbr, parity, last) {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return dist2(urdf, urf, frbr, parity) === 0;
    if (dist2(urdf, urf, frbr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, t.urdfMove[urdf * 18 + m], t.urfMove[urf * 18 + m], t.frbrMove[frbr * 18 + m], parity ^ ((m % 3) === 1 ? 0 : 1), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urf = urf0, frbr = frbr0, parity = parity0;
    let urtoul = urtoul0, ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urf = t.urfMove[urf * 18 + m];
      frbr = t.frbrMove[frbr * 18 + m];
      parity = parity ^ ((m % 3) === 1 ? 0 : 1);
      urtoul = t.urtoulMove[urtoul * 18 + m];
      ubtodf = t.ubtodfMove[ubtodf * 18 + m];
    }
    const urdf = t.merge[urtoul * 336 + ubtodf];
    if (urdf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urdf, urf, frbr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urdf, urf, frbr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, t.flipMove[flip * 18 + m], t.twistMove[twist * 18 + m], t.sliceMove[slice * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: spent };
}

// ---------------------------------------------------------------- driver
const NODES_PER_CUBE = 30000000;
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = cubeFromFacelets(text);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  let { moves } = solveCube(cube, NODES_PER_CUBE, 21);
  if (moves === null) {
    // Fallback: a plain first-solution search with a generous budget.
    const retry = solveCube(cube, 8000000, 22);
    moves = retry.moves ?? [];
    // Last resort: verify nothing — an empty answer scores 0 but keeps the format.
    if (retry.moves === null) moves = [];
  } else {
    // Cheap sanity check: replay the solution on a fresh copy of the cube.
    const check = cubeFromFacelets(text);
    for (const m of moves) applyMove(check, m);
    if (!isSolved(check)) moves = [];
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
