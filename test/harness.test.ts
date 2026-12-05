import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildProblem } from '../src/workspace';
import { runTests, formatReport } from '../src/runner';
import { parseProblemRef } from '../src/leetcode';

const fx = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'test', 'fixtures', 'problems.json'), 'utf8'));
const cfg = { cppCompiler: 'g++', cppFlags: ['-std=c++17', '-O2'], python: 'python3', timeoutMs: 10000 };

const solutions: Record<string, Record<string, string>> = {
  'two-sum': {
    cpp: `class Solution {
public:
    vector<int> twoSum(vector<int>& nums, int target) {
        unordered_map<int,int> m;
        for (int i = 0; i < (int)nums.size(); i++) { if (m.count(target - nums[i])) return {m[target-nums[i]], i}; m[nums[i]] = i; }
        return {};
    }
};`,
    python3: `class Solution:
    def twoSum(self, nums: list[int], target: int) -> list[int]:
        seen = {}
        for i, x in enumerate(nums):
            if target - x in seen:
                return [seen[target - x], i]
            seen[x] = i
`,
  },
  'lru-cache': {
    cpp: `class LRUCache {
    int cap; list<pair<int,int>> l; unordered_map<int, list<pair<int,int>>::iterator> m;
public:
    LRUCache(int capacity) : cap(capacity) {}
    int get(int key) { auto it = m.find(key); if (it == m.end()) return -1; l.splice(l.begin(), l, it->second); return it->second->second; }
    void put(int key, int value) {
        auto it = m.find(key);
        if (it != m.end()) { it->second->second = value; l.splice(l.begin(), l, it->second); return; }
        l.emplace_front(key, value); m[key] = l.begin();
        if ((int)m.size() > cap) { m.erase(l.back().first); l.pop_back(); }
    }
};`,
    python3: `class LRUCache:
    def __init__(self, capacity: int):
        self.c = capacity
        self.d = OrderedDict()

    def get(self, key: int) -> int:
        if key not in self.d:
            return -1
        self.d.move_to_end(key)
        return self.d[key]

    def put(self, key: int, value: int) -> None:
        self.d[key] = value
        self.d.move_to_end(key)
        if len(self.d) > self.c:
            self.d.popitem(last=False)
`,
  },
  'add-two-numbers': {
    cpp: `class Solution {
public:
    ListNode* addTwoNumbers(ListNode* l1, ListNode* l2) {
        ListNode d; ListNode* t = &d; int c = 0;
        while (l1 || l2 || c) { int s = c + (l1 ? l1->val : 0) + (l2 ? l2->val : 0); c = s / 10; t->next = new ListNode(s % 10); t = t->next; if (l1) l1 = l1->next; if (l2) l2 = l2->next; }
        return d.next;
    }
};`,
    python3: `class Solution:
    def addTwoNumbers(self, l1: ListNode | None, l2: ListNode | None) -> ListNode | None:
        d = t = ListNode()
        c = 0
        while l1 or l2 or c:
            s = c + (l1.val if l1 else 0) + (l2.val if l2 else 0)
            c, v = divmod(s, 10)
            t.next = ListNode(v); t = t.next
            l1 = l1.next if l1 else None
            l2 = l2.next if l2 else None
        return d.next
`,
  },
};

test('parseProblemRef', () => {
  assert.deepEqual(parseProblemRef('https://leetcode.com/problems/two-sum/description/?envType=x'), { kind: 'slug', slug: 'two-sum' });
  assert.deepEqual(parseProblemRef('146'), { kind: 'number', id: '146' });
  assert.deepEqual(parseProblemRef('1. Two Sum'), { kind: 'number', id: '1' });
  assert.deepEqual(parseProblemRef('LRU Cache'), { kind: 'slug', slug: 'lru-cache' });
  assert.deepEqual(parseProblemRef('lru-cache'), { kind: 'slug', slug: 'lru-cache' });
});

for (const slug of Object.keys(solutions)) {
  for (const lang of ['cpp', 'python3']) {
    test(`${slug} ${lang}: starter compiles, solution passes`, async () => {
      const built = buildProblem(fx[slug], lang, 'https://leetcode.com');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcw-'));
      for (const [rel, content] of Object.entries(built.files)) {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.writeFileSync(path.join(dir, rel), content);
      }
      assert.match(built.files['tests.txt'], /=> /, 'expected outputs extracted');
      // Starter code: Python must at least import (bodies are `pass`).
      if (lang === 'python3') {
        const r0 = await runTests(dir, cfg);
        assert.ok(!r0.compileError, r0.compileError);
      }
      const f = built.files[built.solutionFile];
      const header = f.slice(0, f.search(/^class /m));
      const sol = lang === 'cpp' ? header + solutions[slug][lang] : header + solutions[slug][lang];
      fs.writeFileSync(path.join(dir, built.solutionFile), sol);
      const r = await runTests(dir, cfg);
      const txt = formatReport(r);
      assert.ok(r.outcomes.length > 0 && r.outcomes.every((o) => o.status === 'pass'), txt);
    });
  }
}
