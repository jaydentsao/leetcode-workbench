import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSource, overall } from '../src/complexity/analyze';

const cases: { name: string; lang: 'cpp' | 'python'; entry: string; expect: string; src: string }[] = [
  { name: 'py binary search', lang: 'python', entry: 'search', expect: 'O(log n)', src: `
class Solution:
    def search(self, nums: List[int], target: int) -> int:
        lo, hi = 0, len(nums) - 1
        while lo <= hi:
            mid = (lo + hi) // 2
            if nums[mid] == target:
                return mid
            elif nums[mid] < target:
                lo = mid + 1
            else:
                hi = mid - 1
        return -1
` },
  { name: 'py sliding window', lang: 'python', entry: 'minSubArrayLen', expect: 'O(n)', src: `
class Solution:
    def minSubArrayLen(self, target: int, nums: List[int]) -> int:
        l = 0
        total = 0
        best = float('inf')
        for r in range(len(nums)):
            total += nums[r]
            while total >= target:
                best = min(best, r - l + 1)
                total -= nums[l]
                l += 1
        return 0 if best == float('inf') else best
` },
  { name: 'py digits', lang: 'python', entry: 'addDigits', expect: 'O(log n)', src: `
class Solution:
    def addDigits(self, num: int) -> int:
        s = 0
        while num:
            s += num % 10
            num //= 10
        return s
` },
  { name: 'py graph dfs visited', lang: 'python', entry: 'countComponents', expect: 'O(n)', src: `
class Solution:
    def countComponents(self, n: int, edges: List[List[int]]) -> int:
        adj = defaultdict(list)
        for a, b in edges:
            adj[a].append(b)
            adj[b].append(a)
        seen = set()
        def dfs(u):
            seen.add(u)
            for v in adj[u]:
                if v not in seen:
                    dfs(v)
        count = 0
        for i in range(n):
            if i not in seen:
                dfs(i)
                count += 1
        return count
` },
  { name: 'cpp dijkstra', lang: 'cpp', entry: 'networkDelayTime', expect: 'O(n log n)', src: `
class Solution {
public:
    int networkDelayTime(vector<vector<int>>& times, int n, int k) {
        vector<vector<pair<int,int>>> g(n + 1);
        for (auto& t : times) g[t[0]].push_back({t[1], t[2]});
        vector<int> dist(n + 1, INT_MAX);
        priority_queue<pair<int,int>, vector<pair<int,int>>, greater<>> pq;
        pq.push({0, k}); dist[k] = 0;
        while (!pq.empty()) {
            auto [d, u] = pq.top(); pq.pop();
            if (d > dist[u]) continue;
            for (auto& [v, w] : g[u]) {
                if (d + w < dist[v]) { dist[v] = d + w; pq.push({dist[v], v}); }
            }
        }
        int ans = *max_element(dist.begin() + 1, dist.end());
        return ans == INT_MAX ? -1 : ans;
    }
};` },
  { name: 'cpp n-queens', lang: 'cpp', entry: 'totalNQueens', expect: 'O(n · n!)', src: `
class Solution {
    int cnt = 0;
    void place(int r, int n, vector<bool>& cols, vector<bool>& d1, vector<bool>& d2) {
        if (r == n) { cnt++; return; }
        for (int c = 0; c < n; c++) {
            if (cols[c] || d1[r + c] || d2[r - c + n]) continue;
            cols[c] = d1[r + c] = d2[r - c + n] = true;
            place(r + 1, n, cols, d1, d2);
            cols[c] = d1[r + c] = d2[r - c + n] = false;
        }
    }
public:
    int totalNQueens(int n) {
        vector<bool> cols(n), d1(2 * n), d2(2 * n);
        place(0, n, cols, d1, d2);
        return cnt;
    }
};` },
  { name: 'cpp reset inner pointer is quadratic', lang: 'cpp', entry: 'f', expect: 'O(n²)', src: `
class Solution {
public:
    int f(vector<int>& a) {
        int n = a.size(), best = 0;
        for (int i = 0; i < n; i++) {
            int j = i;
            while (j < n && a[j] >= a[i]) j++;
            best = max(best, j - i);
        }
        return best;
    }
};` },
  { name: 'py letter combos', lang: 'python', entry: 'letterCombinations', expect: 'O(4ⁿ)', src: `
class Solution:
    def letterCombinations(self, digits: str) -> List[str]:
        m = {"2": "abc", "3": "def"}
        res = []
        def bt(i, cur):
            if i == len(digits):
                res.append(cur)
                return
            for ch in m[digits[i]]:
                bt(i + 1, cur + ch)
        if digits:
            bt(0, "")
        return res
` },
];

for (const c of cases) {
  test(c.name, () => {
    const r = analyzeSource(c.src, c.lang);
    const o = overall(r, c.entry);
    assert.ok(o, 'function found: ' + r.functions.map((f) => f.name).join(','));
    assert.equal(o!.complexity, c.expect, `${c.name}: got ${o!.complexity}\n  ${o!.summary}\n  ${o!.notes.map((n) => n.line + ': ' + n.detail).join('\n  ')}`);
  });
}
