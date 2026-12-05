# LeetCode Workbench

A VS Code extension that sets up a local workspace for a LeetCode problem and estimates the time complexity of your solution as you type.

## Features

**Open a problem.** Run **LeetCode: Open Problem…** and paste a URL (`https://leetcode.com/problems/two-sum/`), a number (`1`), a slug (`two-sum`) or a title (`Two Sum`). It creates `0001-two-sum/` with:

| File | What it is |
| --- | --- |
| `solution.cpp` / `solution.py` | LeetCode's starter code. The small header at the top is safe to paste into LeetCode as is. |
| `README.md` | The problem statement, opened in a preview beside your code. |
| `tests.txt` | The example test cases with their expected outputs. Add your own. |
| `_lc/` | Generated support files (local stand-ins for LeetCode's headers, the test runner). |

**Run tests.** Click **▶ Run tests** above the solution (or the ▶ button in the editor title bar). C++ is compiled with `g++` (configurable) and Python runs with `python3`. Results, timings and anything your code printed show in the **LeetCode** output panel. Supported: normal function problems, design problems (`LRUCache`-style), `ListNode`, `TreeNode`, arrays, nested arrays, strings, chars, booleans, doubles, and in-place (`void`) problems.

**Time complexity.** In any C++ or Python file (not only LeetCode folders):

- a CodeLens above each function: `⏱ O(n log n) time (estimate)`; click it for a line-by-line breakdown,
- a faint hint at the end of each loop line: `⏱ ×n → O(n²)`, `⏱ amortized → O(n)`, `⏱ sort O(n log n)`,
- hover a loop for the reason.

### `tests.txt` format

```
# one line per argument, then optionally "=> expected"
[2,7,11,15]
9
=> [0,1]

[3,2,4]
6
=> [1,2]
```

## How accurate is the complexity estimate?

It is a static heuristic, not a proof. It reads loop headers, nesting, recursion shape and the cost of common library calls. It does **not** run your code.

What it recognizes:

- loop bounds: linear, constant (`i < 26`, direction arrays, literal lists), logarithmic (`i *= 2`, `n /= 10`, `n &= n - 1`, binary search on `lo/hi/mid`), square root (`i * i <= n`, `range(isqrt(n))`);
- amortized patterns: sliding windows and two pointers that never reset, monotonic stacks, BFS queues, level-order `for (sz = q.size())`, adjacency-list iteration in BFS/DFS;
- recursion: divide and conquer (Master theorem), tree traversal, linear recursion, naive branching (`fib` → 2ⁿ), memoization (`@cache`, `memo`/`dp` checks) as states × work, visited-marking DFS and flood fill, backtracking (subsets 2ⁿ, permutations / N-Queens n!, constant branching like phone letters 4ⁿ);
- library costs: `sort`, `priority_queue`, `set`/`map` (log n), `unordered_*` (O(1)), `lower_bound`, linear STL algorithms, `substr`, `heapq`, `bisect`, `sorted`, slicing, `x in list`, `list.pop(0)`, comprehensions, and calls between your own functions.

Known limits:

- Every input size is called **n**. A grid is reported as O(n²) meaning O(m·n); two arrays of sizes m and n are both n; a numeric input (`n` the value) and an array length are not distinguished.
- Hash operations are counted as average O(1).
- Unusual amortized patterns it does not recognize are over-estimated (for example O(n²) for a loop that is really O(n) total).
- Loops whose bound depends on data (`while (x != target)`) are assumed to run up to n times.
- Mutual recursion between two functions is not analyzed.

The repository's test suite (`test/complexity*.test.ts`) has 31 classic solutions with their expected answers; all pass. Treat results outside those patterns as a starting point and check the breakdown.

## LeetCode access

Problem data comes from LeetCode's public GraphQL endpoint (`/graphql`), the same one the website uses. Free problems need no login. **Premium problems** return no content unless you are signed in with Premium: run **LeetCode: Set Session Cookie** and paste your `LEETCODE_SESSION` (and optionally `csrftoken`) cookie from the browser. It is stored in VS Code's secret storage. This is an unofficial API; LeetCode can change it or rate limit it at any time.

The extension does not submit solutions to LeetCode.

## Settings

| Setting | Default | |
| --- | --- | --- |
| `leetcodeWorkbench.defaultLanguage` | `cpp` | `cpp` or `python3` |
| `leetcodeWorkbench.askLanguageEachTime` | `false` | pick from all of LeetCode's languages (others get starter code only) |
| `leetcodeWorkbench.workspaceFolder` | first open folder, else `~/leetcode` | where problem folders go |
| `leetcodeWorkbench.cpp.compiler` | `g++` | e.g. `clang++` |
| `leetcodeWorkbench.cpp.flags` | `-std=c++17 -O2 -Wall` | |
| `leetcodeWorkbench.python.command` | `python3` | |
| `leetcodeWorkbench.runTimeoutSeconds` | `10` | |
| `leetcodeWorkbench.complexity.codeLens` | `true` | |
| `leetcodeWorkbench.complexity.inlineHints` | `true` | |

## Develop

```sh
npm install
npm test            # compile + unit tests (complexity cases and C++/Python runners)
npm run package     # builds leetcode-workbench-0.1.0.vsix
```

Press F5 in VS Code to launch an Extension Development Host. Install the packaged extension with **Extensions: Install from VSIX…** or `code --install-extension leetcode-workbench-0.1.0.vsix`.
