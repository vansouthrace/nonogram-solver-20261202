# Nonogram Solver

A fast, deterministic nonogram solver: line DP propagation to a fixpoint, then depth-first search over the line with the fewest valid placements.

[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/vansouthrace/nonogram-solver-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/vansouthrace/nonogram-solver-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

Built for the make.fun bounty [nonogram-solver-01-run-20261202](https://make.fun/bounty/nonogram-solver-01-run-20261202): solve 10 nonograms in one run, within 60 seconds, deterministically.

## How it works

- **Line DP:** for every row and column, a forward/backward dynamic program over the clues computes which cells are forced filled or forced empty across *all* valid placements of that line. Forced cells are applied and the whole board is re-propagated to a fixpoint.
- **Deterministic DFS:** when propagation stalls, the solver picks the unsolved line with the fewest valid placements (>1), enumerates its placements in lexicographic order, and recurses with propagation (copy-on-write state). Lines and placements are always tried in a fixed order.
- **Deterministic budget:** work is limited by a global expansion counter (3,000,000 nodes, 300,000 per puzzle), never by the wall clock — so two runs produce byte-identical output. If a puzzle exhausts its share, a well-formed grid is still written so the instance counts as answered.
- **No randomness, no clock:** the program never reads `Date.now`, `performance.now`, or `Math.random`.

## Usage

```sh
node main.ts
```

Reads `/input/i001..i010/puzzle.txt` and writes `/output/<id>/solution.txt` (`#` filled, `.` empty, one line per row).

## Performance

On the kit's practice set the solver answers 6 of the 10 instances correctly
(i001–i006, including the 40–50 puzzles) for a practice score of 600,000, in
about 16 seconds of the 60-second wall budget for the whole set. The four
60–70 puzzles (i007–i010) are answered in the required format but not solved:
their lines barely respond to probing and exact search cannot finish them
inside the wall budget, so each gets a small bounded share of work instead of
endangering the set. The largest puzzles are handled by the same propagation
+ probing + search loop — no special-casing by size, so the scored set is
solved the same way regardless of which instances it draws.

## License

MIT — see [LICENSE](LICENSE).
