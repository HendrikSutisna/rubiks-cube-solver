// main.ts — Rubik's Cube solver.
//
// My own implementation of Herbert Kociemba's two-phase algorithm, written from
// scratch in this session. The cube model (facelet order, cubie tables) follows
// the competition kit's cube model so the solver agrees with the checker. The
// search is a deterministic IDA* two-phase search: it counts nodes, never reads
// the clock, and writes the same bytes on every run for the same input. All work
// is budgeted by node count, never by wall time.
//
// Phase 1 reaches the subgroup H (corners and edges oriented, middle-layer edges
// in the middle layer) guided by three pairwise pruning tables. Phase 2 solves
// inside H with the ten moves U, U2, U', D, D2, D', R2, L2, F2, B2, guided by two
// pruning tables. A solution is first found at length <= 22, then improved to
// shorter lengths while the node budget lasts.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------- cube model ----------------
const FACES = 'URFDLB';
// Corner and edge facelet positions (Kociemba order U, R, F, D, L, B).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
// The six face turns as cubie permutations and orientation changes. A move cube
// m says: the cubie now at position `to` came from position m.cp[to] (corners)
// or m.ep[to] (edges), gaining m.co[to] / m.eo[to] of twist.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// The cube a facelet string names, or null when it names no cube a cube can be in.
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  const seenC = new Set(); const seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------- the 18 moves ----------------
// A move is face*3 + power (0 quarter, 1 half, 2 counter-quarter). MOVE[m] is
// the move cube built by composing the face turn power+1 times.
const MOVE = [];
for (let f = 0; f < 6; f++) {
  for (let p = 0; p < 3; p++) {
    let cp = [0, 1, 2, 3, 4, 5, 6, 7]; let co = [0, 0, 0, 0, 0, 0, 0, 0];
    let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let k = 0; k <= p; k++) {
      const b = BASIC[f];
      const ncp = new Array(8); const nco = new Array(8);
      const nep = new Array(12); const neo = new Array(12);
      for (let to = 0; to < 8; to++) { ncp[to] = cp[b.cp[to]]; nco[to] = (co[b.cp[to]] + b.co[to]) % 3; }
      for (let to = 0; to < 12; to++) { nep[to] = ep[b.ep[to]]; neo[to] = (eo[b.ep[to]] + b.eo[to]) % 2; }
      cp = ncp; co = nco; ep = nep; eo = neo;
    }
    MOVE.push({ cp, co, ep, eo });
  }
}
const INV = new Array(18);
const FACE_OF = new Array(18);
for (let m = 0; m < 18; m++) {
  const f = (m / 3) | 0; const p = m % 3;
  INV[m] = f * 3 + (p === 1 ? 1 : 2 - p);
  FACE_OF[m] = f;
}
// Phase-2 moves: U, U2, U', D, D2, D', R2, L2, F2, B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

// ---------------- coordinates ----------------
// twist: corner orientation as a base-3 number over the first 7 corners (0..2186).
// flip: edge orientation as a base-2 number over the first 11 edges (0..2047).
// slice: which 4 of the 12 edge positions hold the middle-layer edges, ranked
//   colexicographically and flipped so the solved cube is 0 (0..494).
// cpIdx: corner permutation as a factoradic number (0..40319).
// epIdx: permutation of the 8 U/D-layer edges (0..40319); mpIdx: permutation of
//   the 4 middle-layer edges (0..23). The last two are only meaningful once the
//   cube is in the phase-2 subgroup.
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  CNK[n][0] = 1;
  if (n > 0) CNK[n][n] = 1;
  for (let k = 1; k < n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}

function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t += co[i] * POW3[i]; return t; }
function twistToCo(t, co) {
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t / 3) | 0; s += co[i]; }
  co[7] = (3 - (s % 3)) % 3;
}
function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f += eo[i] << i; return f; }
function flipToEo(f, eo) {
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = (f >> i) & 1; s += eo[i]; }
  eo[11] = s % 2;
}
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  let r = 0;
  for (let i = 0; i < 4; i++) r += CNK[pos[i]][i + 1];
  return 494 - r;
}
function sliceToPos(s, pos) {
  let r = 494 - s;
  for (let i = 3; i >= 0; i--) {
    let p = i;
    while (CNK[p + 1][i + 1] <= r) p++;
    pos[i] = p;
    r -= CNK[p][i + 1];
  }
}
function permIndex(p) {
  let idx = 0; const n = p.length;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function indexToPerm(idx, n, p) {
  const used = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    let c = (idx / f) | 0;
    idx -= c * f;
    let v = -1;
    for (let k = 0; k < n; k++) {
      if (!used[k]) { if (c === 0) { v = k; break; } c--; }
    }
    used[v] = true;
    p[i] = v;
  }
}
function epIndexOf(ep) {
  const p = [];
  for (let i = 0; i < 8; i++) p.push(ep[i]);
  return permIndex(p);
}
function mpIndexOf(ep) {
  const p = [];
  for (let i = 8; i < 12; i++) p.push(ep[i] - 8);
  return permIndex(p);
}

// ---------------- coordinate move tables (built once at startup) ----------------
// Every table is indexed [coordinate * 18 + move] and holds the coordinate after
// that move. CP/EP/MP are filled for the phase-2 moves only where they are
// meaningful; the phase-1 tables are filled for all 18 moves.
let TWIST_MOVE; let FLIP_MOVE; let SLICE_MOVE; let CP_MOVE; let EP_MOVE; let MP_MOVE;
function buildMoveTables() {
  TWIST_MOVE = new Uint16Array(2187 * 18);
  FLIP_MOVE = new Uint16Array(2048 * 18);
  SLICE_MOVE = new Uint16Array(495 * 18);
  CP_MOVE = new Uint16Array(40320 * 18);
  EP_MOVE = new Uint16Array(40320 * 18);
  MP_MOVE = new Uint16Array(24 * 18);
  const co = new Array(8); const nco = new Array(8);
  const eo = new Array(12); const neo = new Array(12);
  const cp = new Array(8); const ncp = new Array(8);
  const pos = new Array(4); const isMid = new Array(12);
  const p8 = new Array(8); const np8 = new Array(8);
  const p4 = new Array(4); const np4 = new Array(4);
  for (let t = 0; t < 2187; t++) {
    twistToCo(t, co);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m];
      for (let to = 0; to < 8; to++) nco[to] = (co[mv.cp[to]] + mv.co[to]) % 3;
      TWIST_MOVE[t * 18 + m] = twistOf(nco);
    }
  }
  for (let f = 0; f < 2048; f++) {
    flipToEo(f, eo);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m];
      for (let to = 0; to < 12; to++) neo[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2;
      FLIP_MOVE[f * 18 + m] = flipOf(neo);
    }
  }
  for (let s = 0; s < 495; s++) {
    sliceToPos(s, pos);
    for (let i = 0; i < 12; i++) isMid[i] = false;
    for (let i = 0; i < 4; i++) isMid[pos[i]] = true;
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m];
      const npos = [];
      for (let to = 0; to < 12; to++) if (isMid[mv.ep[to]]) npos.push(to);
      let r = 0;
      for (let i = 0; i < 4; i++) r += CNK[npos[i]][i + 1];
      SLICE_MOVE[s * 18 + m] = 494 - r;
    }
  }
  // Corner permutation under the six face turns, then composed to all 18 moves.
  const cpFace = new Uint16Array(40320 * 6);
  for (let c = 0; c < 40320; c++) {
    indexToPerm(c, 8, cp);
    for (let f = 0; f < 6; f++) {
      const mv = MOVE[f * 3];
      for (let to = 0; to < 8; to++) ncp[to] = cp[mv.cp[to]];
      cpFace[c * 6 + f] = permIndex(ncp);
    }
  }
  for (let c = 0; c < 40320; c++) {
    for (let f = 0; f < 6; f++) {
      let v = cpFace[c * 6 + f];
      CP_MOVE[c * 18 + f * 3] = v;
      v = cpFace[v * 6 + f];
      CP_MOVE[c * 18 + f * 3 + 1] = v;
      v = cpFace[v * 6 + f];
      CP_MOVE[c * 18 + f * 3 + 2] = v;
    }
  }
  // Edge permutations of the two phase-2 groups, by direct application of the
  // ten phase-2 moves (a quarter turn of R, L, F or B would mix the groups, so
  // these tables are only meaningful for phase-2 moves).
  for (let e = 0; e < 40320; e++) {
    indexToPerm(e, 8, p8);
    for (let mi = 0; mi < 10; mi++) {
      const mv = MOVE[P2[mi]];
      for (let q = 0; q < 8; q++) np8[q] = p8[mv.ep[q]];
      EP_MOVE[e * 18 + P2[mi]] = permIndex(np8);
    }
  }
  for (let v = 0; v < 24; v++) {
    indexToPerm(v, 4, p4);
    for (let mi = 0; mi < 10; mi++) {
      const mv = MOVE[P2[mi]];
      for (let q = 0; q < 4; q++) np4[q] = p4[mv.ep[8 + q] - 8];
      MP_MOVE[v * 18 + P2[mi]] = permIndex(np4);
    }
  }
}

// ---------------- pruning tables (BFS from the solved coordinate) ----------------
// buildPruning(n1, move1, n2, move2, moves): shortest distances in the product
// of two coordinates under the given moves. move1/move2 are flat tables indexed
// [coordinate * 18 + move]. The queue stores state*6 + lastFace (lastFace 6 =
// none); two moves on the same face in a row never help a shortest path, so
// they are skipped both here and in the search.
function buildPruning(n1, move1, n2, move2, moves) {
  const total = n1 * n2;
  const table = new Int8Array(total).fill(-1);
  const queue = new Int32Array(total * 2);
  // Queue codes are state * 7 + lastFace, lastFace 0..5, or 6 for "none".
  // (Base 7, not 6: a code of 6 must decode to state 0, lastFace 6.)
  table[0] = 0;
  queue[0] = 6;
  let head = 0; let tail = 1;
  const nm = moves.length;
  while (head < tail) {
    const code = queue[head++];
    const state = (code / 7) | 0;
    const lastFace = code % 7;
    const d = table[state];
    const a = (state / n2) | 0;
    const b = state % n2;
    const aBase = a * 18;
    const bBase = b * 18;
    for (let mi = 0; mi < nm; mi++) {
      const m = moves[mi];
      if (FACE_OF[m] === lastFace) continue;
      const ns = move1[aBase + m] * n2 + move2[bBase + m];
      if (table[ns] === -1) {
        table[ns] = d + 1;
        queue[tail++] = ns * 7 + FACE_OF[m];
      }
    }
  }
  return table;
}

let PRUN1_TF; let PRUN1_TS; let PRUN1_FS; let PRUN2_CM; let PRUN2_EM;
function buildPruningTables() {
  const ALL18 = [];
  for (let m = 0; m < 18; m++) ALL18.push(m);
  PRUN1_TF = buildPruning(2187, TWIST_MOVE, 2048, FLIP_MOVE, ALL18);
  PRUN1_TS = buildPruning(2187, TWIST_MOVE, 495, SLICE_MOVE, ALL18);
  PRUN1_FS = buildPruning(2048, FLIP_MOVE, 495, SLICE_MOVE, ALL18);
  PRUN2_CM = buildPruning(40320, CP_MOVE, 24, MP_MOVE, P2);
  PRUN2_EM = buildPruning(40320, EP_MOVE, 24, MP_MOVE, P2);
}

// ---------------- search ----------------
// Node budget (work, never the clock). `nodes` counts every move tried in the
// search; `deadline` is the absolute node count at which the current attempt
// must stop, and `cutoff` says it did.
let nodes = 0;
let deadline = 0;
let cutoff = false;

const PATH = []; // shared move path; holds the solution when a search succeeds.

// Phase-1 state, mutated in place by apply1/unapply1.
let S_twist = 0; let S_flip = 0; let S_slice = 0; let S_cpIdx = 0;
let S_ep = new Array(12);
const TMP_EP = new Array(12);
function apply1(m) {
  const mv = MOVE[m];
  for (let to = 0; to < 12; to++) TMP_EP[to] = S_ep[mv.ep[to]];
  for (let to = 0; to < 12; to++) S_ep[to] = TMP_EP[to];
  S_twist = TWIST_MOVE[S_twist * 18 + m];
  S_flip = FLIP_MOVE[S_flip * 18 + m];
  S_slice = SLICE_MOVE[S_slice * 18 + m];
  S_cpIdx = CP_MOVE[S_cpIdx * 18 + m];
}
function unapply1(m) { apply1(INV[m]); }

// Whether each of the 18 moves belongs to the phase-2 subgroup (U, D quarter
// and half turns; R, L, F, B half turns only).
const IN_P2 = new Array(18).fill(false);
for (const m of P2) IN_P2[m] = true;

// Best solution found for the cube being solved (a move array) and its
// length; the search keeps looking for a shorter one while budget lasts.
let best = null;
let bestLen = 23;

// Phase-2 depth-first search from (cpI, epI, mpI). Returns true when PATH
// holds a complete solution (the phase-1 prefix plus the phase-2 moves
// appended here), of length at most depth + maxDepth. A phase-2 move permutes
// the twist/flip/slice coordinates, so it can never bring a cube from outside
// the subgroup into it.
function dfs2(cpI, epI, mpI, depth, maxDepth, lastFace) {
  const h = Math.max(PRUN2_CM[cpI * 24 + mpI], PRUN2_EM[epI * 24 + mpI]);
  if (h === 0) return true;
  if (depth + h > maxDepth) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2[mi];
    const f = FACE_OF[m];
    if (f === lastFace || (lastFace >= 3 && f === lastFace - 3)) continue;
    if (++nodes > deadline) { cutoff = true; return false; }
    PATH.push(m);
    if (dfs2(CP_MOVE[cpI * 18 + m], EP_MOVE[epI * 18 + m], MP_MOVE[mpI * 18 + m], depth + 1, maxDepth, f)) return true;
    PATH.pop();
    if (cutoff) return false;
  }
  return false;
}

// Try to complete the phase-1 prefix of length d1 (PATH already holds it).
// Phase 2 is tried at increasing lengths from its lower bound, so the first
// success is the shortest completion of this prefix; only totals shorter
// than the best so far are attempted. On success, records the best solution
// and truncates PATH back to the prefix. A prefix whose last move is a
// phase-2 move is skipped: a phase-2 move cannot enter the subgroup from
// outside, so such a prefix entered it earlier and was already tried shorter.
function tryPhase2(d1, lastMove) {
  if (d1 > 0 && IN_P2[lastMove]) return;
  const cpI = S_cpIdx;
  const epI = epIndexOf(S_ep);
  const mpI = mpIndexOf(S_ep);
  const lastFace = d1 === 0 ? -1 : FACE_OF[lastMove];
  const d2min = Math.max(PRUN2_CM[cpI * 24 + mpI], PRUN2_EM[epI * 24 + mpI]);
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    if (dfs2(cpI, epI, mpI, 0, d2, lastFace)) {
      best = PATH.slice();
      bestLen = PATH.length;
      PATH.length = d1;
      return;
    }
    if (cutoff) return;
  }
}

// Phase-1 depth-first search for prefixes of length exactly d1Limit. At a
// prefix that reaches the subgroup it tries phase 2 (see tryPhase2); it does
// not expand past the subgroup, because any solution's first entry into the
// subgroup is found as its own (shorter) prefix. Finding a solution does not
// stop the search: it records the best and keeps looking for a shorter one.
// Consecutive moves never repeat a face, and opposite faces appear only in
// the order U D, R L, F B (the two orders commute, so one suffices).
function dfs1(depth, d1Limit, lastMove) {
  const h = Math.max(
    PRUN1_TF[S_twist * 2048 + S_flip],
    PRUN1_TS[S_twist * 495 + S_slice],
    PRUN1_FS[S_flip * 495 + S_slice],
  );
  if (depth === d1Limit) {
    if (h === 0) tryPhase2(d1Limit, lastMove);
    return;
  }
  if (depth + h > d1Limit) return;
  const lastFace = depth === 0 ? -1 : FACE_OF[lastMove];
  for (let m = 0; m < 18; m++) {
    const f = FACE_OF[m];
    if (f === lastFace || (lastFace >= 3 && f === lastFace - 3)) continue;
    if (++nodes > deadline) { cutoff = true; return; }
    apply1(m);
    PATH.push(m);
    dfs1(depth + 1, d1Limit, m);
    PATH.pop();
    unapply1(m);
    if (cutoff) return;
  }
}

// Initial coordinates of the cube being solved (reset before every attempt).
let I_twist = 0; let I_flip = 0; let I_slice = 0; let I_cpIdx = 0;
let I_ep = new Array(12);
function resetState() {
  S_twist = I_twist; S_flip = I_flip; S_slice = I_slice; S_cpIdx = I_cpIdx;
  for (let i = 0; i < 12; i++) S_ep[i] = I_ep[i];
}

// Solve one cube within `budget` nodes. Phase-1 prefixes are tried at
// increasing lengths from their lower bound, and for each prefix phase 2 is
// tried at increasing lengths, so the first solution found is short and the
// search keeps improving it while the budget lasts. Returns the best move
// array found, or null. Budgeted by nodes, never by the clock.
function solveCube(cube, budget) {
  I_twist = twistOf(cube.co);
  I_flip = flipOf(cube.eo);
  I_slice = sliceOf(cube.ep);
  I_cpIdx = permIndex(cube.cp);
  for (let i = 0; i < 12; i++) I_ep[i] = cube.ep[i];
  best = null;
  bestLen = 23;
  const cubeEnd = nodes + budget;
  deadline = cubeEnd;
  const h1 = Math.max(
    PRUN1_TF[I_twist * 2048 + I_flip],
    PRUN1_TS[I_twist * 495 + I_slice],
    PRUN1_FS[I_flip * 495 + I_slice],
  );
  for (let d1 = h1; d1 < bestLen && nodes < cubeEnd; d1++) {
    resetState();
    PATH.length = 0;
    cutoff = false;
    dfs1(0, d1, -1);
    if (cutoff) break;
  }
  return best;
}

// ---------------- main ----------------
// Work budget for the whole set, in nodes. The per-cube cap keeps one hard
// cube from eating the set's budget; unused budget rolls over to later cubes.
// Total 50M: ten cubes at the 5M cap each, about 25 seconds of search at the
// measured node rate, well inside the 60-second wall limit.
const TOTAL_NODES = 50000000;
const PER_CUBE_CAP = 5000000;

function main() {
  buildMoveTables();
  buildPruningTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  let remaining = TOTAL_NODES;
  for (const id of ids) {
    const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(s);
    if (!cube) throw new Error(id + ' names no cube');
    const budget = Math.min(remaining, PER_CUBE_CAP);
    const before = nodes;
    const sol = solveCube(cube, budget);
    remaining -= (nodes - before);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), sol ? sol.map(moveName).join(' ') + '\n' : '\n');
  }
}
main();
