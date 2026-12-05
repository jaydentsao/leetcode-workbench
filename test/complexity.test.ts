import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSource, overall } from '../src/complexity/analyze';

const cases: { name: string; lang: 'cpp' | 'python'; entry: string; expect: string; src: string }[] = [
  { name: 'cpp two-sum hashmap', lang: 'cpp', entry: 'twoSum', expect: 'O(n)', src: `
class Solution {
public:
    vector<int> twoSum(vector<int>& nums, int target) {
        unordered_map<int,int> seen;
        for (int i = 0; i < nums.size(); i++) {
            auto it = seen.find(target - nums[i]);
            if (it != seen.end()) return {it->second, i};
            seen[nums[i]] = i;
        }
        return {};
    }
};` },
  { name: 'cpp two-sum brute', lang: 'cpp', entry: 'twoSum', expect: 'O(n²)', src: `
class Solution {
public:
    vector<int> twoSum(vector<int>& nums, int target) {
        int n = nums.size();
        for (int i = 0; i < n; ++i)
            for (int j = i + 1; j < n; ++j)
                if (nums[i] + nums[j] == target) return {i, j};
        return {};
    }
};` },
  { name: 'cpp sort + two pointers', lang: 'cpp', entry: 'threeSum', expect: 'O(n²)', src: `
class Solution {
public:
    vector<vector<int>> threeSum(vector<int>& nums) {
        sort(nums.begin(), nums.end());
        vector<vector<int>> res;
        for (int i = 0; i < (int)nums.size(); i++) {
            int l = i + 1, r = nums.size() - 1;
            while (l < r) {
                int s = nums[i] + nums[l] + nums[r];
                if (s < 0) l++; else if (s > 0) r--; else { res.push_back({nums[i], nums[l], nums[r]}); l++; r--; }
            }
        }
        return res;
    }
};` },
  { name: 'cpp binary search', lang: 'cpp', entry: 'search', expect: 'O(log n)', src: `
class Solution {
public:
    int search(vector<int>& nums, int target) {
        int lo = 0, hi = nums.size() - 1;
        while (lo <= hi) {
            int mid = lo + (hi - lo) / 2;
            if (nums[mid] == target) return mid;
            if (nums[mid] < target) lo = mid + 1; else hi = mid - 1;
        }
        return -1;
    }
};` },
  { name: 'cpp sliding window', lang: 'cpp', entry: 'lengthOfLongestSubstring', expect: 'O(n)', src: `
class Solution {
public:
    int lengthOfLongestSubstring(string s) {
        vector<int> cnt(128, 0);
        int left = 0, best = 0;
        for (int right = 0; right < s.size(); right++) {
            cnt[s[right]]++;
            while (cnt[s[right]] > 1) { cnt[s[left]]--; left++; }
            best = max(best, right - left + 1);
        }
        return best;
    }
};` },
  { name: 'cpp fib naive', lang: 'cpp', entry: 'fib', expect: 'O(2ⁿ)', src: `
class Solution {
public:
    int fib(int n) {
        if (n < 2) return n;
        return fib(n - 1) + fib(n - 2);
    }
};` },
  { name: 'cpp merge sort', lang: 'cpp', entry: 'sortArray', expect: 'O(n log n)', src: `
class Solution {
    void ms(vector<int>& a, int lo, int hi) {
        if (hi - lo < 1) return;
        int mid = (lo + hi) / 2;
        ms(a, lo, mid);
        ms(a, mid + 1, hi);
        vector<int> tmp;
        int i = lo, j = mid + 1;
        while (i <= mid && j <= hi) tmp.push_back(a[i] <= a[j] ? a[i++] : a[j++]);
        while (i <= mid) tmp.push_back(a[i++]);
        while (j <= hi) tmp.push_back(a[j++]);
        for (int k = lo; k <= hi; k++) a[k] = tmp[k - lo];
    }
public:
    vector<int> sortArray(vector<int>& nums) { ms(nums, 0, nums.size() - 1); return nums; }
};` },
  { name: 'cpp tree depth', lang: 'cpp', entry: 'maxDepth', expect: 'O(n)', src: `
class Solution {
public:
    int maxDepth(TreeNode* root) {
        if (!root) return 0;
        return 1 + max(maxDepth(root->left), maxDepth(root->right));
    }
};` },
  { name: 'cpp islands dfs lambda', lang: 'cpp', entry: 'numIslands', expect: 'O(n²)', src: `
class Solution {
public:
    int numIslands(vector<vector<char>>& grid) {
        int m = grid.size(), n = grid[0].size(), cnt = 0;
        function<void(int,int)> dfs = [&](int i, int j) {
            if (i < 0 || j < 0 || i >= m || j >= n || grid[i][j] != '1') return;
            grid[i][j] = '0';
            dfs(i + 1, j); dfs(i - 1, j); dfs(i, j + 1); dfs(i, j - 1);
        };
        for (int i = 0; i < m; i++)
            for (int j = 0; j < n; j++)
                if (grid[i][j] == '1') { cnt++; dfs(i, j); }
        return cnt;
    }
};` },
  { name: 'cpp permutations', lang: 'cpp', entry: 'permute', expect: 'O(n · n!)', src: `
class Solution {
    vector<vector<int>> res;
    void bt(vector<int>& nums, vector<int>& path, vector<bool>& used) {
        if (path.size() == nums.size()) { res.push_back(path); return; }
        for (int i = 0; i < nums.size(); i++) {
            if (used[i]) continue;
            used[i] = true; path.push_back(nums[i]);
            bt(nums, path, used);
            path.pop_back(); used[i] = false;
        }
    }
public:
    vector<vector<int>> permute(vector<int>& nums) {
        vector<int> path; vector<bool> used(nums.size());
        bt(nums, path, used);
        return res;
    }
};` },
  { name: 'cpp heap kth', lang: 'cpp', entry: 'findKthLargest', expect: 'O(n log n)', src: `
class Solution {
public:
    int findKthLargest(vector<int>& nums, int k) {
        priority_queue<int, vector<int>, greater<int>> pq;
        for (int x : nums) { pq.push(x); if (pq.size() > k) pq.pop(); }
        return pq.top();
    }
};` },
  { name: 'cpp monotonic stack', lang: 'cpp', entry: 'dailyTemperatures', expect: 'O(n)', src: `
class Solution {
public:
    vector<int> dailyTemperatures(vector<int>& t) {
        vector<int> ans(t.size());
        stack<int> st;
        for (int i = 0; i < t.size(); i++) {
            while (!st.empty() && t[st.top()] < t[i]) { ans[st.top()] = i - st.top(); st.pop(); }
            st.push(i);
        }
        return ans;
    }
};` },
  { name: 'cpp BFS level order', lang: 'cpp', entry: 'levelOrder', expect: 'O(n)', src: `
class Solution {
public:
    vector<vector<int>> levelOrder(TreeNode* root) {
        vector<vector<int>> res; if (!root) return res;
        queue<TreeNode*> q; q.push(root);
        while (!q.empty()) {
            int sz = q.size(); vector<int> lvl;
            for (int i = 0; i < sz; i++) {
                TreeNode* n = q.front(); q.pop(); lvl.push_back(n->val);
                if (n->left) q.push(n->left);
                if (n->right) q.push(n->right);
            }
            res.push_back(lvl);
        }
        return res;
    }
};` },
  { name: 'cpp memo dp', lang: 'cpp', entry: 'uniquePaths', expect: 'O(n²)', src: `
class Solution {
    int memo[101][101];
    int go(int i, int j) {
        if (i == 0 || j == 0) return 1;
        if (memo[i][j] != -1) return memo[i][j];
        return memo[i][j] = go(i - 1, j) + go(i, j - 1);
    }
public:
    int uniquePaths(int m, int n) { memset(memo, -1, sizeof memo); return go(m - 1, n - 1); }
};` },
  { name: 'cpp count bits', lang: 'cpp', entry: 'hammingWeight', expect: 'O(log n)', src: `
class Solution {
public:
    int hammingWeight(int n) { int c = 0; while (n) { n &= n - 1; c++; } return c; }
};` },
  { name: 'py two-sum', lang: 'python', entry: 'twoSum', expect: 'O(n)', src: `
class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        seen = {}
        for i, x in enumerate(nums):
            if target - x in seen:
                return [seen[target - x], i]
            seen[x] = i
` },
  { name: 'py in-list scan', lang: 'python', entry: 'containsDuplicate', expect: 'O(n²)', src: `
class Solution:
    def containsDuplicate(self, nums: List[int]) -> bool:
        seen = []
        for x in nums:
            if x in seen:
                return True
            seen.append(x)
        return False
` },
  { name: 'py sort', lang: 'python', entry: 'merge', expect: 'O(n log n)', src: `
class Solution:
    def merge(self, intervals: List[List[int]]) -> List[List[int]]:
        intervals.sort(key=lambda x: x[0])
        out = []
        for s, e in intervals:
            if out and out[-1][1] >= s:
                out[-1][1] = max(out[-1][1], e)
            else:
                out.append([s, e])
        return out
` },
  { name: 'py lru_cache', lang: 'python', entry: 'climbStairs', expect: 'O(n)', src: `
class Solution:
    def climbStairs(self, n: int) -> int:
        @cache
        def dp(i):
            if i <= 1:
                return 1
            return dp(i - 1) + dp(i - 2)
        return dp(n)
` },
  { name: 'py subsets', lang: 'python', entry: 'subsets', expect: 'O(2ⁿ · n)', src: `
class Solution:
    def subsets(self, nums: List[int]) -> List[List[int]]:
        res = []
        def bt(start, path):
            res.append(path[:])
            for i in range(start, len(nums)):
                path.append(nums[i])
                bt(i + 1, path)
                path.pop()
        bt(0, [])
        return res
` },
  { name: 'py comprehension nested', lang: 'python', entry: 'f', expect: 'O(n²)', src: `
class Solution:
    def f(self, nums: List[int]) -> int:
        return sum(1 for i in range(len(nums)) for j in range(i) if nums[j] > nums[i])
` },
  { name: 'py bfs grid', lang: 'python', entry: 'orangesRotting', expect: 'O(n²)', src: `
class Solution:
    def orangesRotting(self, grid: List[List[int]]) -> int:
        m, n = len(grid), len(grid[0])
        q = deque()
        for i in range(m):
            for j in range(n):
                if grid[i][j] == 2:
                    q.append((i, j))
        mins = 0
        while q:
            for _ in range(len(q)):
                i, j = q.popleft()
                for di, dj in ((1,0),(-1,0),(0,1),(0,-1)):
                    x, y = i + di, j + dj
                    if 0 <= x < m and 0 <= y < n and grid[x][y] == 1:
                        grid[x][y] = 2
                        q.append((x, y))
            mins += 1
        return mins
` },
  { name: 'py sqrt loop', lang: 'python', entry: 'isPrime', expect: 'O(√n)', src: `
class Solution:
    def isPrime(self, n: int) -> bool:
        i = 2
        for i in range(2, isqrt(n) + 1):
            if n % i == 0:
                return False
        return True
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
