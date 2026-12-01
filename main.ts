// Two-phase Rubik's cube solver, written for make.fun's
// rubiks-cube-solver-01-run-20261129 bounty.
//
// Idea: Kociemba's two-phase algorithm. Phase 1 drives the cube into
// the subgroup <U, D, R2, F2, L2, B2> (all corners and edges oriented,
// slice edges in the slice), phase 2 finishes inside that subgroup.
// The search is iterative-deepening DFS with pruning tables, driven
// by a fixed node budget (never by the clock, so two runs agree
// byte for byte). It keeps searching after the first solution for
// shorter ones until the budget is spent, and it tries three whole
// -cube orientations (three choices of which face pair is U/D) plus
// the inverse cube, keeping the shortest solution found.
//
// Node 22 runs this file as-is (plain JavaScript, erasable-syntax
// only). Only node:fs / node:path are used. No network, no clock.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------
// Cubie model. Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7),
// edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11). A quarter turn
// is a permutation plus an orientation delta, per face U R F D L B.
const FACES = 'URFDLB';
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
// Facelet positions of each corner / edge, in Kociemba's order.
const fl = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FL = [
  [fl('U', 9), fl('R', 1), fl('F', 3)], [fl('U', 7), fl('F', 1), fl('L', 3)],
  [fl('U', 1), fl('L', 1), fl('B', 3)], [fl('U', 3), fl('B', 1), fl('R', 3)],
  [fl('D', 3), fl('F', 9), fl('R', 7)], [fl('D', 1), fl('L', 9), fl('F', 7)],
  [fl('D', 7), fl('B', 9), fl('L', 7)], [fl('D', 9), fl('R', 9), fl('B', 7)],
];
const EDGE_FL = [
  [fl('U', 6), fl('R', 2)], [fl('U', 8), fl('F', 2)], [fl('U', 4), fl('L', 2)], [fl('U', 2), fl('B', 2)],
  [fl('D', 6), fl('R', 8)], [fl('D', 2), fl('F', 8)], [fl('D', 4), fl('L', 8)], [fl('D', 8), fl('B', 8)],
  [fl('F', 6), fl('R', 4)], [fl('F', 4), fl('L', 6)], [fl('B', 6), fl('L', 4)], [fl('B', 4), fl('R', 6)],
];
const CORNER_COL = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COL = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function cubeFromFacelets(s) {
  // No centre check on purpose: a whole-cube rotation moves the
  // centres, so a rotated cube's facelet string has e.g. 'R' on the
  // U centre. Corners and edges below still validate the state
  // fully (each piece seen exactly once, orientations consistent).
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  const cp = new Array(8).fill(-1); const co = new Array(8).fill(0);
  const ep = new Array(12).fill(-1); const eo = new Array(12).fill(0);
  const seenC = new Set(); const seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FL[i][ori]] !== 'U' && s[CORNER_FL[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = s[CORNER_FL[i][(ori + 1) % 3]]; const c2 = s[CORNER_FL[i][(ori + 2) % 3]];
    const j = CORNER_COL.findIndex((cc) => cc[0] === s[CORNER_FL[i][ori]] && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FL[i][0]]; const b = s[EDGE_FL[i][1]];
    let j = EDGE_COL.findIndex((ec) => ec[0] === a && ec[1] === b); let o = 0;
    if (j < 0) { j = EDGE_COL.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function applyQuarter(c, face) {
  const m = BASIC[face];
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = c.cp[m.cp[i]]; co[i] = (c.co[m.cp[i]] + m.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = c.ep[m.ep[i]]; eo[i] = (c.eo[m.ep[i]] + m.eo[i]) % 2; }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}
// move m = face*3 + power (0 quarter, 1 half, 2 counter-quarter)
function applyMove(c, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyQuarter(c, face);
  return c;
}
function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
function invertCube(c) {
  // Inverse permutation: piece at position i came from cp[i]; invert it.
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}
function faceletsOf(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FL[i][(n + c.co[i]) % 3]] = CORNER_COL[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FL[i][(n + c.eo[i]) % 2]] = EDGE_COL[c.ep[i]][n];
  return out.join('');
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const invertMove = (m) => (m % 3 === 1 ? m : m + (m % 3 === 0 ? 2 : -2));

// ------------------------------------------------------------------
// Combinatorics: binomial coefficients, combination ranking of a
// subset of positions, permutation ranking (Lehmer code).
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  for (let k = 0; k <= n; k++) CNK[n][k] = k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function combRank(pos) { // pos sorted ascending, size k
  let r = 0;
  for (let i = 0; i < pos.length; i++) r += CNK[pos[i]][i + 1];
  return r;
}
function combUnrank(rank, n, k) {
  const pos = new Array(k); let x = k;
  for (let i = k - 1; i >= 0; i--) {
    let c = n - 1;
    while (CNK[c][x] > rank) c--;
    pos[i] = c; rank -= CNK[c][x]; x--; n = c;
  }
  return pos;
}
function permRank(seq) { // seq: permutation of 0..n-1
  let r = 0;
  for (let i = 0; i < seq.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < seq.length; j++) if (seq[j] < seq[i]) smaller++;
    r = r * (seq.length - i) + smaller;
  }
  return r;
}
function permUnrank(rank, n) {
  const pool = []; for (let i = 0; i < n; i++) pool.push(i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (rank / f) | 0; rank %= f;
    out[i] = pool.splice(q, 1)[0];
  }
  return out;
}
// A tracked-piece coordinate: comb over the positions holding pieces
// in [lo..hi] times permCount, plus the permutation rank of those
// pieces in position order. `span` is how many positions the
// combination ranges over (8 for URtoDF, 12 otherwise).
function pieceCoord(perm, lo, hi, span) {
  const pos = []; const vals = [];
  for (let i = 0; i < span; i++) if (perm[i] >= lo && perm[i] <= hi) { pos.push(i); vals.push(perm[i] - lo); }
  if (pos.length !== hi - lo + 1) return -1;
  return combRank(pos) * FACT[pos.length] + permRank(vals);
}
function pieceSet(perm, coord, lo, hi, span) {
  const k = hi - lo + 1;
  const comb = (coord / FACT[k]) | 0; const pr = coord % FACT[k];
  const pos = combUnrank(comb, span, k);
  const vals = permUnrank(pr, k);
  for (let i = 0; i < perm.length; i++) perm[i] = -1;
  for (let i = 0; i < k; i++) perm[pos[i]] = lo + vals[i];
  return perm;
}

// ------------------------------------------------------------------
// Coordinates of a cube state.
const N_TWIST = 2187, N_FLIP = 2048, N_FR = 11880, N_SLICE = 495;
const N_URF = 20160, N_URDF = 20160, N_URUL = 1320, N_UBDF = 1320;
function twistOf(c) { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + c.co[i]; return v; }
function flipOf(c) { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i]; return v; }
function setTwist(c, v) {
  let parity = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; parity += c.co[i]; v = (v / 3) | 0; }
  c.co[7] = (3 - (parity % 3)) % 3;
}
function setFlip(c, v) {
  let parity = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; parity += c.eo[i]; v = (v / 2) | 0; }
  c.eo[11] = parity % 2;
}
function cornerParity(c) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}
// Phase-2 moves: U U2 U' R2 F2 D D2 D' L2 B2 (move numbers).
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN2 = new Uint8Array(18); for (const m of MOVES2) IN2[m] = 1;
// After a move of face f (0..5), the next face may not be f, and an
// opposite face may only follow in the order U<D, R<L, F<B, so the
// same two faces never appear in both orders.
const NEXT1 = []; const NEXT2 = [];
for (let last = 0; last < 7; last++) {
  const a = []; const b = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) a.push(face * 3 + p);
  }
  for (const m of MOVES2) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) b.push(m);
  }
  NEXT1.push(Int8Array.from(a)); NEXT2.push(Int8Array.from(b));
}
// Parity flips on a quarter turn of R, F, L or B (odd permutation).
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

const T = {};
function buildMoveTable(kind, size) {
  // kind: 'twist' | 'flip' | 'fr' | 'urf' | 'urdf' | 'urul' | 'ubdf'
  const table = new Int32Array(size * 18);
  const c = { cp: new Array(8).fill(-1), co: new Array(8).fill(0), ep: new Array(12).fill(-1), eo: new Array(12).fill(0) };
  const get = () => {
    if (kind === 'twist') return twistOf(c);
    if (kind === 'flip') return flipOf(c);
    if (kind === 'fr') return pieceCoord(c.ep, 8, 11, 12);
    if (kind === 'urf') return pieceCoord(c.cp, 0, 5, 8);
    if (kind === 'urdf') return pieceCoord(c.ep, 0, 5, 8);
    if (kind === 'urul') return pieceCoord(c.ep, 0, 2, 12);
    return pieceCoord(c.ep, 3, 5, 12);
  };
  const set = (v) => {
    c.cp.fill(-1); c.co.fill(0); c.ep.fill(-1); c.eo.fill(0);
    if (kind === 'twist') setTwist(c, v);
    else if (kind === 'flip') setFlip(c, v);
    else if (kind === 'fr') pieceSet(c.ep, v, 8, 11, 12);
    else if (kind === 'urf') pieceSet(c.cp, v, 0, 5, 8);
    else if (kind === 'urdf') pieceSet(c.ep, v, 0, 5, 8);
    else if (kind === 'urul') pieceSet(c.ep, v, 0, 2, 12);
    else pieceSet(c.ep, v, 3, 5, 12);
  };
  for (let i = 0; i < size; i++) {
    set(i);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        applyQuarter(c, f);
        const g = get();
        table[i * 18 + f * 3 + k] = g < 0 ? 0 : g;
      }
      applyQuarter(c, f);
    }
  }
  return table;
}
function buildPrune(size, moves, next, root = 0) {
  // BFS from the solved state's index (root). For the phase-1
  // tables the solved slice combination is 494 (slice edges in
  // positions 8..11), not 0, so the root is not the zero index.
  const table = new Uint8Array(size).fill(255);
  table[root] = 0; let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (let k = 0; k < moves.length; k++) {
        const j = next(i, moves[k]);
        if (j >= 0 && j < size && table[j] === 255) { table[j] = depth + 1; done++; }
      }
    }
  }
  return table;
}
function initTables() {
  if (T.ready) return;
  T.twist = buildMoveTable('twist', N_TWIST);
  T.flip = buildMoveTable('flip', N_FLIP);
  T.fr = buildMoveTable('fr', N_FR);
  T.urf = buildMoveTable('urf', N_URF);
  T.urdf = buildMoveTable('urdf', N_URDF);
  T.urul = buildMoveTable('urul', N_URUL);
  T.ubdf = buildMoveTable('ubdf', N_UBDF);
  const all = Array.from({ length: 18 }, (_, m) => m);
  T.sliceFlip = buildPrune(N_SLICE * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE; const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + ((T.fr[slice * 24 * 18 + m] / 24) | 0);
  }, N_SLICE - 1);
  T.sliceTwist = buildPrune(N_SLICE * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE; const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + ((T.fr[slice * 24 * 18 + m] / 24) | 0);
  }, N_SLICE - 1);
  // Phase-2 pruning on (coord, slicePerm, parity), slicePerm = fr % 24.
  const frPerm = (fr, m) => T.fr[fr * 18 + m] % 24;
  T.p2urf = buildPrune(N_URF * 24 * 2, MOVES2, (i, m) => {
    const parity = i % 2; const sp = ((i / 2) | 0) % 24; const urf = ((i / 48) | 0);
    const fr = 494 * 24 + sp;
    return (T.urf[urf * 18 + m] * 24 + frPerm(fr, m)) * 2 + PARITY_MOVE[parity][m];
  });
  T.p2urdf = buildPrune(N_URDF * 24 * 2, MOVES2, (i, m) => {
    const parity = i % 2; const sp = ((i / 2) | 0) % 24; const urdf = ((i / 48) | 0);
    const fr = 494 * 24 + sp;
    return (T.urdf[urdf * 18 + m] * 24 + frPerm(fr, m)) * 2 + PARITY_MOVE[parity][m];
  });
  T.ready = true;
}

// ------------------------------------------------------------------
// The search. One solve() call works on one cube state with a fixed
// node budget; it returns the shortest move list it found (or null).
function solveCube(start, nodeBudget, first = false, cap = 23) {
  initTables();
  const flip0 = flipOf(start); const twist0 = twistOf(start);
  const fr0 = pieceCoord(start.ep, 8, 11, 12); const slice0 = (fr0 / 24) | 0;
  const path = new Int8Array(64);
  let best = null; let bestLen = cap; let spent = 0; let stop = false;
  const dist1 = (flip, twist, slice) => Math.max(
    T.sliceFlip[N_SLICE * flip + slice], T.sliceTwist[N_SLICE * twist + slice]);
  const dist2 = (urdf, urf, sp, parity) => Math.max(
    T.p2urdf[(urdf * 24 + sp) * 2 + parity], T.p2urf[(urf * 24 + sp) * 2 + parity]);

  function phase2(depth, togo, urdf, urf, sp, parity, last) {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return dist2(urdf, urf, sp, parity) === 0;
    if (dist2(urdf, urf, sp, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      const fr = 494 * 24 + sp;
      if (phase2(depth + 1, togo - 1, T.urdf[urdf * 18 + m], T.urf[urf * 18 + m],
        T.fr[fr * 18 + m] % 24, PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }
  function startPhase2(d1) {
    const c = cloneCube(start);
    for (let i = 0; i < d1; i++) applyMove(c, path[i]);
    const urf = pieceCoord(c.cp, 0, 5, 8);
    const urdf = pieceCoord(c.ep, 0, 5, 8);
    const sp = pieceCoord(c.ep, 8, 11, 12) % 24;
    const parity = cornerParity(c);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urdf, urf, sp, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urdf, urf, sp, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }
  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m],
        (T.fr[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }
  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return best;
}

// ------------------------------------------------------------------
// Whole-cube rotations. A sticker is located by its face normal and
// its row/col offsets; rotating the cube by a 3x3 integer matrix
// moves every sticker, and the facelet string is rebuilt from the
// moved stickers. The same matrix maps a move on the rotated cube
// back to a move on the original cube.
const FACE_VEC = {
  U: { n: [0, 1, 0], r: [1, 0, 0], d: [0, 0, 1] },
  D: { n: [0, -1, 0], r: [1, 0, 0], d: [0, 0, -1] },
  F: { n: [0, 0, 1], r: [1, 0, 0], d: [0, -1, 0] },
  B: { n: [0, 0, -1], r: [-1, 0, 0], d: [0, -1, 0] },
  R: { n: [1, 0, 0], r: [0, 0, -1], d: [0, -1, 0] },
  L: { n: [-1, 0, 0], r: [0, 0, 1], d: [0, -1, 0] },
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const matVec = (M, v) => [dot(M[0], v), dot(M[1], v), dot(M[2], v)];
const transpose = (M) => [[M[0][0], M[1][0], M[2][0]], [M[0][1], M[1][1], M[2][1]], [M[0][2], M[1][2], M[2][2]]];
function vecFace(v) {
  for (const f of FACES) { const fv = FACE_VEC[f]; if (fv.n[0] === v[0] && fv.n[1] === v[1] && fv.n[2] === v[2]) return f; }
  return null;
}
function rotateFacelets(s, M) {
  const inv = transpose(M);
  const out = new Array(54);
  for (let fi = 0; fi < 6; fi++) {
    const tf = FACES[fi]; const tv = FACE_VEC[tf];
    for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
      const p = [tv.n[0] + tv.r[0] * (col - 1) + tv.d[0] * (row - 1),
        tv.n[1] + tv.r[1] * (col - 1) + tv.d[1] * (row - 1),
        tv.n[2] + tv.r[2] * (col - 1) + tv.d[2] * (row - 1)];
      const sp = matVec(inv, p); const sn = matVec(inv, tv.n);
      const sf = vecFace(sn); const sv = FACE_VEC[sf];
      const srow = dot(sp, sv.d) + 1; const scol = dot(sp, sv.r) + 1;
      const letter = s[9 * FACES.indexOf(sf) + srow * 3 + scol];
      // Rename the colour by the same rotation, so the centres stay
      // U/R/F/D/L/B and the rotated cube is a cube in the fixed
      // frame whose solved state is the identity. Without the
      // rename, a rotated solved cube would not be "solved".
      out[fi * 9 + row * 3 + col] = vecFace(matVec(M, FACE_VEC[letter].n));
    }
  }
  return out.join('');
}
function faceMapFor(M) {
  // rotated face f' turns the original face whose normal is M^T n(f').
  const inv = transpose(M);
  const map = new Array(6);
  for (let i = 0; i < 6; i++) map[i] = FACES.indexOf(vecFace(matVec(inv, FACE_VEC[FACES[i]].n)));
  return map;
}
function matMul(A, B) {
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) C[i][j] += A[i][k] * B[k][j];
  return C;
}
// All 24 whole-cube rotations, generated from two quarter turns
// (about the R and F axes) in a fixed breadth-first order, so the
// list is deterministic. Three of them change which face pair is
// U/D; the rest rotate within the same axis.
const ROTATIONS = (() => {
  const gens = [
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  ];
  const seen = new Set(); const list = [];
  const queue = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]]];
  seen.add(JSON.stringify(queue[0]));
  while (queue.length > 0) {
    const m = queue.shift(); list.push(m);
    for (const g of gens) {
      const n = matMul(g, m); const key = JSON.stringify(n);
      if (!seen.has(key)) { seen.add(key); queue.push(n); }
    }
  }
  return list;
})();
function mapMovesBack(moves, M) {
  const map = faceMapFor(M);
  return moves.map((m) => map[(m / 3) | 0] * 3 + (m % 3));
}

// ------------------------------------------------------------------
// Driver: solve every cube in the input dir. Node budgets are
// counted in search nodes, never in wall time, so repeated runs
// are identical.
//
// Driver: four views per cube (the three choices of which face
// pair is U/D, plus the inverse cube), each searched with a fixed
// node budget for the shortest solution it can find, keeping the
// best across views. Node budgets are counted in search nodes,
// never in wall time, so repeated runs are identical.
const NODES_PER_VIEW = 5000000;
const NODES_PER_CUBE = 4000000;
const AXIS_ROTATIONS = [ROTATIONS[0], ROTATIONS[1], ROTATIONS[2]];

function solveOne(facelets) {
  const start = cubeFromFacelets(facelets);
  if (start === null) return [];
  const views = [];
  for (const M of AXIS_ROTATIONS) views.push({ s: rotateFacelets(facelets, M), M, inv: false });
  views.push({ s: faceletsOf(invertCube(start)), M: ROTATIONS[0], inv: true });
  let best = null;
  const unmap = (sol, v) => {
    let mapped = v.inv ? sol.slice().reverse().map(invertMove) : mapMovesBack(sol, v.M);
    // A mapped solution must solve the original cube; keep it only
    // when it does (guards against any rotation-mapping slip).
    const check = cloneCube(start);
    for (const m of mapped) applyMove(check, m);
    return isSolved(check) ? mapped : null;
  };
  for (const v of views) {
    if (best !== null && best.length <= 15) break;
    const c = cubeFromFacelets(v.s);
    if (c === null) continue;
    const sol = solveCube(c, NODES_PER_VIEW);
    if (sol === null) continue;
    const mapped = unmap(sol, v);
    if (mapped !== null && (best === null || mapped.length < best.length)) best = mapped;
  }
  if (best === null) {
    // Fallback: one long single-view search so every instance is
    // still answered with a solving sequence.
    const sol = solveCube(start, NODES_PER_CUBE);
    best = sol === null ? [] : sol;
  }
  return best;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const moves = solveOne(facelets);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
