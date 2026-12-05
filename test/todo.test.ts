import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelFor, splitRefs, TodoList } from '../src/todo';

test('add keeps order, dedupes and fills details', () => {
  const l = new TodoList();
  assert.equal(l.add({ slug: 'two-sum' }, '2026-01-01'), true);
  assert.equal(l.add({ slug: 'lru-cache', id: '146', title: 'LRU Cache', difficulty: 'Medium' }), true);
  assert.equal(l.add({ slug: 'two-sum', id: '1', title: 'Two Sum', difficulty: 'Easy' }), false);
  assert.deepEqual(l.items.map((i) => i.slug), ['two-sum', 'lru-cache']);
  assert.equal(labelFor(l.items[0]), '1. Two Sum');
  assert.equal(l.items[0].status, 'todo');
  assert.equal(l.items[0].added, '2026-01-01');
});

test('status changes from opening and test runs', () => {
  const l = new TodoList();
  l.add({ slug: 'a' });
  l.add({ slug: 'b' });
  assert.equal(l.recordOpened('a'), true);
  assert.equal(l.find('a')!.status, 'attempted');
  assert.equal(l.recordRun('b', false), 'attempted');
  assert.equal(l.recordRun('a', true, '2026-02-02'), 'solved');
  assert.equal(l.find('a')!.solved, '2026-02-02');
  // A failing run later does not un-solve it, and opening it again changes nothing.
  assert.equal(l.recordRun('a', false), 'solved');
  assert.equal(l.recordOpened('a'), false);
  assert.equal(l.recordRun('not-on-list', true), undefined);
  l.setStatus('a', 'todo');
  assert.equal(l.find('a')!.solved, undefined);
});

test('active and solved views', () => {
  const l = new TodoList();
  for (const s of ['a', 'b', 'c', 'd']) l.add({ slug: s });
  l.setStatus('b', 'solved', '2026-01-01');
  l.setStatus('d', 'solved', '2026-03-01');
  assert.deepEqual(l.active().map((i) => i.slug), ['a', 'c']);
  assert.deepEqual(l.solvedItems().map((i) => i.slug), ['d', 'b']);
});

test('move skips solved items and stops at the ends', () => {
  const l = new TodoList();
  for (const s of ['a', 'b', 'c']) l.add({ slug: s });
  l.setStatus('b', 'solved');
  assert.equal(l.move('c', -1), true);
  assert.deepEqual(l.active().map((i) => i.slug), ['c', 'a']);
  assert.equal(l.move('c', -1), false);
  assert.equal(l.move('a', 1), false);
  assert.equal(l.moveToTop('a'), true);
  assert.deepEqual(l.active().map((i) => i.slug), ['a', 'c']);
  assert.equal(l.remove('a'), true);
  assert.equal(l.remove('a'), false);
});

test('parse is lenient and round-trips', () => {
  const l = TodoList.parse(JSON.stringify({
    problems: [
      { slug: 'Two-Sum', status: 'solved', solved: '2026-01-01', added: '2025-12-01', id: 1 },
      'lru-cache',
      { slug: 'x', status: 'weird' },
      { nope: true },
      { slug: 'two-sum' },
    ],
  }));
  assert.deepEqual(l.items.map((i) => [i.slug, i.status]), [['two-sum', 'solved'], ['lru-cache', 'todo'], ['x', 'todo']]);
  assert.equal(l.items[0].id, '1');
  assert.deepEqual(TodoList.parse(l.serialize()).items, l.items);
  assert.equal(TodoList.parse('').items.length, 0);
  assert.equal(TodoList.parse('["a","b"]').items.length, 2);
  assert.throws(() => TodoList.parse('{oops'));
});

test('splitRefs', () => {
  assert.deepEqual(splitRefs('1, two-sum\nhttps://leetcode.com/problems/lru-cache/ ;  Merge Intervals ,'), [
    '1', 'two-sum', 'https://leetcode.com/problems/lru-cache/', 'Merge Intervals',
  ]);
});
