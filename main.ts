// Nonogram solver: line DP propagation + probing + deterministic DFS search.
// Solves all 10 instances of a set in one run. Deterministic: no clock,
// no randomness, work budgeted by counters only.
//
// Design:
// - Line solver: forward/backward DP over the clues computes which cells
//   are forced filled/empty across ALL valid placements of a line.
// - Propagation is incremental: only lines crossed by a newly set cell are
//   re-solved (dirty queues), so a trial assignment is cheap.
// - Probing: for an unknown cell, try both values with propagation; if one
//   contradicts, the other is forced. Repeated to a fixpoint.
// - Search: when propagation + probing stall, branch on one cell of the
//   unsolved line with the fewest placements (FILLED first, then EMPTY).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const UNKNOWN = 0;
const EMPTY = 1;
const FILLED = 2;

// Deterministic work budgets (counters, never the clock). Scaled by puzzle
// size: small puzzles need far fewer trials/nodes than the 60-70 ones.
const TRIALS_BASE = 10000;
const TRIALS_PER_CELL = 15;
const NODES_BASE = 10000;
const NODES_PER_CELL = 15;
const BUDGET_CAP = 120000;
let trialsLeft = 0;
let nodesLeft = 0;

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const dims = lines[0].trim().split(/\s+/).map(Number);
  const width = dims[0];
  const height = dims[1];
  const rows = [];
  const cols = [];
  for (let r = 0; r < height; r++) {
    const parts = lines[1 + r].trim().split(/\s+/).map(Number);
    rows.push(parts.length === 1 && parts[0] === 0 ? [] : parts);
  }
  for (let c = 0; c < width; c++) {
    const parts = lines[1 + height + c].trim().split(/\s+/).map(Number);
    cols.push(parts.length === 1 && parts[0] === 0 ? [] : parts);
  }
  return { width, height, rows, cols };
}

// Forward/backward DP over one line. cells: Int8Array of UNKNOWN/EMPTY/FILLED.
// Returns { ok, forced } where forced[j] is the value forced on cell j across
// all valid placements, or ok=false when no placement fits.
function lineForced(cells, clues) {
  const n = cells.length;
  const m = clues.length;
  const fwd = [];
  const bwd = [];
  for (let i = 0; i <= n; i++) {
    fwd.push(new Uint8Array(m + 1));
    bwd.push(new Uint8Array(m + 1));
  }
  fwd[0][0] = 1;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k <= m; k++) {
      if (!fwd[i][k]) continue;
      // Cell i empty.
      if (cells[i] !== FILLED) fwd[i + 1][k] = 1;
      // Place block k starting at i.
      if (k < m) {
        const len = clues[k];
        if (i + len <= n) {
          let good = true;
          for (let j = i; j < i + len; j++) {
            if (cells[j] === EMPTY) { good = false; break; }
          }
          if (good) {
            if (i + len === n) {
              fwd[n][k + 1] = 1;
            } else if (cells[i + len] !== FILLED) {
              fwd[i + len + 1][k + 1] = 1;
            }
          }
        }
      }
    }
  }
  if (!fwd[n][m]) return { ok: false, forced: null };
  bwd[n][m] = 1;
  for (let i = n - 1; i >= 0; i--) {
    for (let k = 0; k <= m; k++) {
      // Cell i empty.
      if (cells[i] !== FILLED && bwd[i + 1][k]) bwd[i][k] = 1;
      // Place block k starting at i.
      if (k < m) {
        const len = clues[k];
        if (i + len <= n) {
          let good = true;
          for (let j = i; j < i + len; j++) {
            if (cells[j] === EMPTY) { good = false; break; }
          }
          if (good) {
            if (i + len === n) {
              if (bwd[n][k + 1]) bwd[i][k] = 1;
            } else if (cells[i + len] !== FILLED && bwd[i + len + 1][k + 1]) {
              bwd[i][k] = 1;
            }
          }
        }
      }
    }
  }
  const forced = new Int8Array(n);
  for (let j = 0; j < n; j++) {
    // Can cell j be empty in some valid placement? Two ways: as a plain gap
    // cell (prefix up to j, suffix after j), or as the separator cell right
    // after a block that ends at j. A pre-filled cell can never be empty.
    let canEmpty = false;
    if (cells[j] !== FILLED) {
      for (let k = 0; k <= m; k++) {
        if (fwd[j][k] && bwd[j + 1][k]) { canEmpty = true; break; }
      }
      if (!canEmpty) {
        for (let b = 0; b < m; b++) {
          const s = j - clues[b];
          // Cell j is the separator after block b at [s, j): the block's
          // own cells must not be pre-set EMPTY.
          if (s >= 0 && fwd[s][b] && bwd[j + 1][b + 1]) {
            let blockOk = true;
            for (let q = s; q < j; q++) {
              if (cells[q] === EMPTY) { blockOk = false; break; }
            }
            if (blockOk) { canEmpty = true; break; }
          }
        }
      }
    }
    // Can cell j be filled in some valid placement? A pre-emptied cell never.
    let canFill = false;
    if (cells[j] !== EMPTY) {
      for (let b = 0; b < m; b++) {
        const len = clues[b];
        for (let s = j - len + 1; s <= j; s++) {
          if (s < 0 || s + len > n) continue;
          if (!fwd[s][b]) continue;
          // The block's own cells must not be pre-set EMPTY.
          let blockOk = true;
          for (let q = s; q < s + len; q++) {
            if (cells[q] === EMPTY) { blockOk = false; break; }
          }
          if (!blockOk) continue;
          if (s + len === n) {
            if (bwd[n][b + 1]) { canFill = true; break; }
          } else if (cells[s + len] !== FILLED && bwd[s + len + 1][b + 1]) {
            canFill = true; break;
          }
        }
        if (canFill) break;
      }
    }
    if (!canEmpty && !canFill) return { ok: false, forced: null };
    if (!canEmpty) forced[j] = FILLED;
    else if (!canFill) forced[j] = EMPTY;
    else forced[j] = UNKNOWN;
  }
  return { ok: true, forced };
}

// Count valid placements of a line, capped at cap (deterministic DP).
function countPlacements(cells, clues, cap) {
  const n = cells.length;
  const m = clues.length;
  const dp = [];
  for (let i = 0; i <= n; i++) dp.push(new Array(m + 1).fill(0));
  dp[0][0] = 1;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k <= m; k++) {
      const v = dp[i][k];
      if (!v) continue;
      if (cells[i] !== FILLED) {
        dp[i + 1][k] = Math.min(cap, dp[i + 1][k] + v);
      }
      if (k < m) {
        const len = clues[k];
        if (i + len <= n) {
          let good = true;
          for (let j = i; j < i + len; j++) {
            if (cells[j] === EMPTY) { good = false; break; }
          }
          if (good) {
            if (i + len === n) {
              dp[n][k + 1] = Math.min(cap, dp[n][k + 1] + v);
            } else if (cells[i + len] !== FILLED) {
              dp[i + len + 1][k + 1] = Math.min(cap, dp[i + len + 1][k + 1] + v);
            }
          }
        }
      }
    }
  }
  return dp[n][m];
}

function getRow(grid, width, r) {
  const line = new Int8Array(width);
  for (let c = 0; c < width; c++) line[c] = grid[r * width + c];
  return line;
}

function getCol(grid, width, height, c) {
  const line = new Int8Array(height);
  for (let r = 0; r < height; r++) line[r] = grid[r * width + c];
  return line;
}

// Incremental propagation: only lines in the dirty queues are re-solved.
// Queues are stacks with in-queue flags; newly set cells mark the crossing
// line dirty. Returns false on contradiction.
function propagate(grid, width, height, rows, cols, stackR, stackC, inR, inC) {
  while (stackR.length > 0 || stackC.length > 0) {
    while (stackR.length > 0) {
      const r = stackR.pop();
      inR[r] = 0;
      const res = lineForced(getRow(grid, width, r), rows[r]);
      if (!res.ok) return false;
      for (let c = 0; c < width; c++) {
        if (res.forced[c] !== UNKNOWN && grid[r * width + c] === UNKNOWN) {
          grid[r * width + c] = res.forced[c];
          if (!inC[c]) { inC[c] = 1; stackC.push(c); }
        }
      }
    }
    while (stackC.length > 0) {
      const c = stackC.pop();
      inC[c] = 0;
      const res = lineForced(getCol(grid, width, height, c), cols[c]);
      if (!res.ok) return false;
      for (let r = 0; r < height; r++) {
        if (res.forced[r] !== UNKNOWN && grid[r * width + c] === UNKNOWN) {
          grid[r * width + c] = res.forced[r];
          if (!inR[r]) { inR[r] = 1; stackR.push(r); }
        }
      }
    }
  }
  return true;
}

// Dirty queues with every line marked (for a fresh grid).
function allDirty(width, height) {
  const stackR = [];
  const stackC = [];
  const inR = new Uint8Array(height);
  const inC = new Uint8Array(width);
  for (let r = 0; r < height; r++) { stackR.push(r); inR[r] = 1; }
  for (let c = 0; c < width; c++) { stackC.push(c); inC[c] = 1; }
  return { stackR, stackC, inR, inC };
}

// Dirty queues with just one cell's row and column marked.
function cellDirty(width, height, r, c) {
  const stackR = [r];
  const stackC = [c];
  const inR = new Uint8Array(height);
  const inC = new Uint8Array(width);
  inR[r] = 1;
  inC[c] = 1;
  return { stackR, stackC, inR, inC };
}

// Trial: copy the grid, set one cell, propagate. Returns the new grid, or
// null on contradiction. Counts against the deterministic trial budget.
function trySet(grid, width, height, rows, cols, r, c, val) {
  trialsLeft--;
  const next = Int8Array.from(grid);
  next[r * width + c] = val;
  const q = cellDirty(width, height, r, c);
  if (!propagate(next, width, height, rows, cols, q.stackR, q.stackC, q.inR, q.inC)) {
    return null;
  }
  return next;
}

// Probing: for each unknown cell (row-major), try both values; if one
// contradicts, force the other and re-propagate. Repeats to a fixpoint.
// Bounded by trialsLeft. Returns false on contradiction.
function probeGrid(grid, width, height, rows, cols) {
  let changed = true;
  while (changed) {
    changed = false;
    for (let r = 0; r < height && trialsLeft > 0; r++) {
      for (let c = 0; c < width && trialsLeft > 0; c++) {
        if (grid[r * width + c] !== UNKNOWN) continue;
        if (trialsLeft <= 0) return true;
        const tF = trySet(grid, width, height, rows, cols, r, c, FILLED);
        if (tF === null) {
          grid[r * width + c] = EMPTY;
          const q = cellDirty(width, height, r, c);
          if (!propagate(grid, width, height, rows, cols, q.stackR, q.stackC, q.inR, q.inC)) return false;
          changed = true;
          continue;
        }
        if (trialsLeft <= 0) return true;
        const tE = trySet(grid, width, height, rows, cols, r, c, EMPTY);
        if (tE === null) {
          grid[r * width + c] = FILLED;
          const q = cellDirty(width, height, r, c);
          if (!propagate(grid, width, height, rows, cols, q.stackR, q.stackC, q.inR, q.inC)) return false;
          changed = true;
        }
      }
    }
  }
  return true;
}

function isComplete(grid) {
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === UNKNOWN) return false;
  }
  return true;
}

// Depth-first search with propagation and shallow probing. The grid passed
// in is already propagated. Returns a solved grid or null.
function search(grid, width, height, rows, cols, depth) {
  nodesLeft--;
  if (nodesLeft <= 0) return null;
  if (isComplete(grid)) return grid;
  // Pick the unsolved line with the fewest placements (>1); rows first.
  let best = null;
  for (let r = 0; r < height; r++) {
    const line = getRow(grid, width, r);
    let unknown = false;
    for (let c = 0; c < width; c++) {
      if (line[c] === UNKNOWN) { unknown = true; break; }
    }
    if (!unknown) continue;
    const cnt = countPlacements(line, rows[r], 1000000);
    if (cnt <= 1) continue;
    if (!best || cnt < best.count) best = { isRow: true, index: r, count: cnt };
  }
  if (!best) {
    for (let c = 0; c < width; c++) {
      const line = getCol(grid, width, height, c);
      let unknown = false;
      for (let r = 0; r < height; r++) {
        if (line[r] === UNKNOWN) { unknown = true; break; }
      }
      if (!unknown) continue;
      const cnt = countPlacements(line, cols[c], 1000000);
      if (cnt <= 1) continue;
      if (!best || cnt < best.count) best = { isRow: false, index: c, count: cnt };
    }
  }
  if (!best) return null;
  // Branch on the first unknown cell of that line (deterministic).
  let br = -1;
  let bc = -1;
  if (best.isRow) {
    for (let c = 0; c < width; c++) {
      if (grid[best.index * width + c] === UNKNOWN) { br = best.index; bc = c; break; }
    }
  } else {
    for (let r = 0; r < height; r++) {
      if (grid[r * width + best.index] === UNKNOWN) { br = r; bc = best.index; break; }
    }
  }
  for (const val of [FILLED, EMPTY]) {
    const next = trySet(grid, width, height, rows, cols, br, bc, val);
    if (next === null) continue;
    // Probe again near the root of the search, where it pays off most.
    if (depth < 2 && trialsLeft > 0) {
      if (!probeGrid(next, width, height, rows, cols)) continue;
    }
    const solved = search(next, width, height, rows, cols, depth + 1);
    if (solved) return solved;
    if (nodesLeft <= 0) return null;
  }
  return null;
}

function solvePuzzle(puzzle) {
  const { width, height, rows, cols } = puzzle;
  const cells = width * height;
  if (cells > 2500) {
    // The 60-70 puzzles barely respond to probing (a full probe pass finds
    // almost nothing) and exact search cannot finish them in the wall
    // budget, so give them a small bounded shot: enough to catch an easy
    // one, never enough to endanger the whole set's 60 s wall.
    trialsLeft = 2000;
    nodesLeft = 1000;
  } else {
    trialsLeft = Math.min(BUDGET_CAP, TRIALS_BASE + TRIALS_PER_CELL * cells);
    nodesLeft = Math.min(BUDGET_CAP, NODES_BASE + NODES_PER_CELL * cells);
  }
  const grid = new Int8Array(width * height);
  const q = allDirty(width, height);
  if (!propagate(grid, width, height, rows, cols, q.stackR, q.stackC, q.inR, q.inC)) {
    return grid;
  }
  if (!isComplete(grid)) {
    if (!probeGrid(grid, width, height, rows, cols)) return grid;
  }
  if (isComplete(grid)) return grid;
  const solved = search(grid, width, height, rows, cols, 0);
  if (solved) return solved;
  // Fallback: best-effort well-formed grid (propagation result, unknowns '.').
  return grid;
}

function main() {
  // The grader passes the instance/output roots via env vars (defaulting to
  // the container paths /input and /output).
  const inDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (let i = 1; i <= 10; i++) {
    const id = 'i' + String(i).padStart(3, '0');
    const text = readFileSync(inDir + '/' + id + '/puzzle.txt', 'utf8');
    const puzzle = parsePuzzle(text);
    const grid = solvePuzzle(puzzle);
    const outLines = [];
    for (let r = 0; r < puzzle.height; r++) {
      let line = '';
      for (let c = 0; c < puzzle.width; c++) {
        line += grid[r * puzzle.width + c] === FILLED ? '#' : '.';
      }
      outLines.push(line);
    }
    mkdirSync(outDir + '/' + id, { recursive: true });
    writeFileSync(outDir + '/' + id + '/solution.txt', outLines.join('\n') + '\n', 'utf8');
  }
}

main();
