// Heuristic time-complexity estimation over the IR. Everything is expressed in a
// single size variable n (the input size); see README for what this can and cannot do.
import { Cost, FACT, O1, OLOG, ON, ONLOGN, OSQRT, cmp, expo, format, isConst, max, mul, poly } from './cost';
import { parseCpp } from './cppParse';
import { IRFile, IRFunction, IRNode, Lang, LoopNode } from './ir';
import { parsePython } from './pyParse';

export interface Note {
  line: number; // 0-based
  label: string; // short, for inline hints, e.g. "×n" or "sort O(n log n)"
  detail: string; // sentence for hover / report
  cost?: string; // formatted total cost of this node, when meaningful
}

export interface FunctionResult {
  name: string;
  line: number;
  endLine: number;
  cost: Cost;
  complexity: string;
  summary: string;
  notes: Note[];
}

export interface FileResult {
  lang: Lang;
  functions: FunctionResult[];
}

interface Eval {
  perCall: Cost; // cost each time this code runs
  amortized: Cost; // total cost shared across all runs (e.g. visited-DFS, monotonic stack pops)
}

const ZERO: Eval = { perCall: O1, amortized: O1 };

interface SelfCall {
  args: string;
  inLoop: LoopNode | undefined;
  loopIter: Cost | undefined;
  isReturn: boolean;
  stmtKey: string;
  afterText: string; // statements following the call in the same loop body (for un-marking detection)
}

interface Ctx {
  fn: IRFunction;
  file: IRFile;
  notes: Note[];
  loops: { node: LoopNode; iter: Cost; queueLoop: boolean }[];
  selfCalls: SelfCall[];
  visitedRecursion: boolean;
}

const CONST_NAME = /^(?:[A-Z_][A-Z0-9_]*|\d+|dirs?\w*|directions?\w*|DIR\w*|moves|deltas|d[xy]|neighbors4|\w*[Dd]irs?)$/;
const ADJ_INDEX = /^(\w*(adj|graph|edges|children|nei|nbrs|neighbors|g|tree|out|in)\w*)\s*\[.+\]$/i;
const LITERAL_COLLECTION = /^[\[({]|^"|^'|^(string\.)?ascii_\w+|^digits$|^string\.\w+/;

function iterNote(c: Cost): string {
  if (isConst(c)) return '×1';
  return '×' + format(c).slice(2, -1);
}

function identifiers(s: string): string[] {
  return [...new Set((s.match(/[A-Za-z_]\w*/g) ?? []).filter((w) => !KEYWORDS.has(w)))];
}
const KEYWORDS = new Set(['and', 'or', 'not', 'in', 'is', 'None', 'True', 'False', 'true', 'false', 'nullptr', 'NULL', 'int', 'auto', 'size', 'length', 'len', 'empty', 'self', 'this', 'const', 'long', 'size_t', 'unsigned']);

function isNumericConstExpr(s: string): boolean {
  const t = s.trim();
  if (!t) return true;
  return t.split(/[\s+\-*/%()<>=!&|^,]+/).filter(Boolean).every((w) => CONST_NAME.test(w) || /^\d+(\.\d+)?[uUlL]*$/.test(w) || /^1e\d+$/.test(w));
}

function looksLikeQueueCond(cond: string): string | undefined {
  // while (!q.empty()) / while q: / while (q.size()) / while stack and ...
  const m =
    cond.match(/!\s*([A-Za-z_]\w*)\s*(?:\.|->)\s*empty\s*\(\s*\)/) ??
    cond.match(/^\s*([A-Za-z_]\w*)\s*(?:\.|->)\s*size\s*\(\s*\)\s*(?:>\s*0)?\s*$/) ??
    cond.match(/^\s*(?:len\(\s*)?([A-Za-z_]\w*)\)?\s*(?:>\s*0)?\s*(?:and\b|$)/);
  if (!m) return undefined;
  const name = m[1];
  if (/^(n|m|k|i|j|x|y|num|nums|lo|hi|left|right|l|r|low|high|cur|curr|node|head|fast|slow|true|True)$/.test(name)) return undefined;
  return name;
}

// ---------------------------------------------------------------- loop bounds

function forIterations(loop: LoopNode, ctx: Ctx, lang: Lang): { iter: Cost; why: string; amortizedHint?: string } {
  const outer = ctx.loops.length ? ctx.loops[ctx.loops.length - 1] : undefined;

  if (loop.loopKind === 'for') {
    const cond = loop.cond ?? '';
    const upd = loop.update ?? '';
    const init = loop.init ?? '';
    const v = init.match(/([A-Za-z_]\w*)\s*=/)?.[1] ?? cond.match(/([A-Za-z_]\w*)/)?.[1] ?? '';
    if (!cond) return { iter: ON, why: 'loop with no exit condition in the header' };
    if (/(\*=|\/=|<<=|>>=)/.test(upd) || new RegExp(`${v}\\s*=\\s*${v}\\s*[*/]`).test(upd))
      return { iter: OLOG, why: 'loop variable is multiplied or divided each step' };
    if (v && new RegExp(`\\b${v}\\s*\\*\\s*${v}\\b`).test(cond)) return { iter: OSQRT, why: `runs while ${v}² ≤ bound` };
    const rhs = cond.replace(/^[^<>!=]*[<>!=]=?/, '');
    const qSize = cond.match(/([A-Za-z_]\w*)\s*(?:\.|->)\s*size\s*\(\s*\)/)?.[1];
    const rhsVar = rhs.trim().match(/^([A-Za-z_]\w*)$/)?.[1];
    const sizeVar = rhsVar && ctx.loops.some((l) => l.queueLoop && new RegExp(`\\b${rhsVar}\\s*=\\s*(\\w+\\s*(\\.|->)\\s*size\\s*\\(|len\\()`).test(l.node.bodyText));
    if ((qSize || sizeVar) && ctx.loops.some((l) => l.queueLoop)) return { iter: O1, why: 'level-by-level BFS: each node is handled once overall', amortizedHint: 'bfs-level' };
    if (isNumericConstExpr(rhs) && isNumericConstExpr(init.replace(/^[^=]*=/, ''))) return { iter: O1, why: 'constant bound' };
    return { iter: ON, why: 'linear bound' };
  }

  if (loop.loopKind === 'foreach') {
    const it = (loop.iter ?? '').trim();
    if (lang === 'python') {
      const r = pythonIterable(it);
      if (r) return r;
    }
    if (LITERAL_COLLECTION.test(it) || CONST_NAME.test(it)) return { iter: O1, why: 'iterates over a fixed set of values' };
    const base = it.match(/^([A-Za-z_]\w*)\s*(\[|$)/)?.[1];
    if (base && ctx.file.types.get(base) === 'constmap') return { iter: O1, why: `iterates over an entry of the constant table ${base}` };
    if (ADJ_INDEX.test(it) && (ctx.visitedRecursion || ctx.loops.some((l) => l.queueLoop)))
      return { iter: O1, why: 'adjacency list: every edge is visited once overall, counted as O(n) in total', amortizedHint: 'adj' };
    if (lang === 'python' && /^(len\(|range\()/.test(it)) return { iter: ON, why: 'linear range' };
    if (outer && ADJ_INDEX.test(it)) return { iter: ON, why: 'neighbors of one node (up to n)' };
    return { iter: ON, why: `iterates over ${it.length > 30 ? 'a collection' : it}` };
  }

  // while / do-while
  const cond = loop.cond ?? '';
  const body = loop.bodyText;
  const vars = identifiers(cond);
  for (const v of vars) {
    const halving = new RegExp(
      `\\b${v}\\s*(/=|>>=|//=)|\\b${v}\\s*=\\s*${v}\\s*(/|>>|//)|\\b${v}\\s*&=\\s*\\(?${v}\\s*-\\s*1|\\b${v}\\s*\\*=|\\b${v}\\s*<<=|\\b${v}\\s*=\\s*${v}\\s*\\*\\s*\\d`,
    );
    if (halving.test(body)) return { iter: OLOG, why: `${v} is halved (or multiplied) each step` };
  }
  if (/\bmid\b/.test(body) && /(\/\s*2|>>\s*1|\/\/\s*2)/.test(body) && /\b(lo|hi|low|high|left|right|l|r|start|end)\b/.test(cond))
    return { iter: OLOG, why: 'binary search: the range halves each step' };

  const q = looksLikeQueueCond(cond);
  const popRe = q ? new RegExp(`\\b${q}\\s*(\\.|->)\\s*(pop|popleft|pop_front|pop_back|popitem)\\b|heappop\\(\\s*${q}`) : undefined;
  if (q && popRe!.test(body)) {
    // Inside another loop, a queue/stack loop is amortized: either a monotonic stack (each item pushed/popped once)
    // or a BFS/DFS guarded by a visited mark.
    if (ctx.loops.length) return { iter: ON, why: `each item is pushed and popped from ${q} at most once overall`, amortizedHint: 'queue' };
    return { iter: ON, why: `processes each item of ${q} once` };
  }

  // Sliding window / two pointers inside another loop: the pointer only moves forward and is not reset.
  if (ctx.loops.length) {
    const outerLoop = ctx.loops[ctx.loops.length - 1].node;
    const moves = (v: string) =>
      new RegExp(`(\\+\\+\\s*${v}\\b|\\b${v}\\s*\\+\\+|--\\s*${v}\\b|\\b${v}\\s*--|\\b${v}\\s*[+-]=\\s*1\\b)`).test(body);
    let movers = vars.filter(moves);
    if (!movers.length) {
      // e.g. while (count[s[right]] > 1) { count[s[left]]--; left++; }: the pointer is used as an index
      movers = identifiers(body).filter((v) => moves(v) && new RegExp(`\\[[^\\]]*\\b${v}\\b[^\\]]*\\]`).test(body));
    }
    const outerHeader = outerLoop.header;
    const outerBodyMinusThis = outerLoop.bodyText.replace(loop.bodyText, '');
    const resets = (v: string) =>
      new RegExp(`(^|[^\\w.])${v}\\s*=[^=]`).test(outerBodyMinusThis) || new RegExp(`\\b${v}\\b`).test(outerLoop.target ?? '') ||
      new RegExp(`\\b${v}\\s*=`).test(outerLoop.init ?? '') || (outerLoop.loopKind === 'for' && new RegExp(`\\b${v}\\b`).test(outerHeader) && false);
    if (movers.length && movers.every((v) => !resets(v))) {
      return { iter: ON, why: `${movers.join(', ')} only moves forward and is never reset, so this loop runs O(n) times in total`, amortizedHint: 'pointer' };
    }
  }
  return { iter: ON, why: 'assumed to run up to n times' };
}

function pythonIterable(it: string): { iter: Cost; why: string; amortizedHint?: string } | undefined {
  const s = it.replace(/^(enumerate|reversed|zip|sorted)\((.*)\)$/, '$2').trim();
  const range = s.match(/^range\((.*)\)$/);
  if (range) {
    const args = splitArgs(range[1]);
    if (/isqrt|sqrt|\*\*\s*0?\.5/.test(range[1])) return { iter: OSQRT, why: 'range up to √n' };
    if (args.every((a) => isNumericConstExpr(a))) return { iter: O1, why: 'constant range' };
    if (args.length === 3 && /^\s*-?\d+\s*$/.test(args[2]) === false && /\*|<</.test(args[2])) return { iter: ON, why: 'range with a variable step' };
    return { iter: ON, why: 'linear range' };
  }
  if (LITERAL_COLLECTION.test(s) || CONST_NAME.test(s)) return { iter: O1, why: 'iterates over a fixed set of values' };
  return undefined;
}

function splitArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = '';
  for (const c of s) {
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) depth--;
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// ---------------------------------------------------------------- library calls

interface LibHit { cost: Cost; label: string }

function cppLibraryCosts(text: string, file: IRFile): LibHit[] {
  const hits: LibHit[] = [];
  const add = (re: RegExp, cost: Cost, label: string) => { if (re.test(text)) hits.push({ cost, label }); };
  add(/(?<![.>\w])(sort|stable_sort|partial_sort)\s*\(/, ONLOGN, 'sort');
  add(/(?<![.>\w])(reverse|accumulate|count|count_if|find|find_if|max_element|min_element|minmax_element|fill|copy|iota|unique|rotate|nth_element|all_of|any_of|none_of|equal|remove|remove_if|transform|partial_sum|next_permutation|prev_permutation|memset|make_heap|reduce|adjacent_difference|inner_product|is_sorted|search)\s*\(/, ON, 'linear algorithm');
  add(/(?<![.>\w])(lower_bound|upper_bound|binary_search|equal_range|push_heap|pop_heap)\s*\(/, OLOG, 'binary search / heap op');
  // container construction with a size: vector<int> a(n), string s(n, 'x'), .assign(n, ..), .resize(n)
  if (/\b(vector|string)\s*<?[^;]*?>?\s*\w+\s*\(\s*[A-Za-z_][^)]*\)/.test(text) && !/\(\s*\)/.test(text)) hits.push({ cost: ON, label: 'build a size-n container' });
  add(/\.(assign|resize)\s*\(\s*[A-Za-z_]/, ON, 'resize a container');
  add(/\.substr\s*\(/, ON, 'substr copies');

  for (const m of text.matchAll(/\b([A-Za-z_]\w*)\s*(?:\.|->)\s*(insert|erase|find|count|lower_bound|upper_bound|push|pop|emplace|contains)\s*\(/g)) {
    const kind = file.types.get(m[1]);
    const op = m[2];
    if (!kind) continue;
    if (/^(set|map|multiset|multimap)$/.test(kind)) hits.push({ cost: OLOG, label: `${kind}.${op}` });
    else if (kind === 'priority_queue' && /^(push|pop|emplace)$/.test(op)) hits.push({ cost: OLOG, label: `priority_queue.${op}` });
    else if (/^(vector|string|deque)$/.test(kind) && /^(insert|erase|find)$/.test(op)) hits.push({ cost: ON, label: `${kind}.${op} shifts/scans` });
  }
  for (const m of text.matchAll(/\b([A-Za-z_]\w*)\s*\[/g)) {
    const kind = file.types.get(m[1]);
    if (kind === 'map' || kind === 'multimap') { hits.push({ cost: OLOG, label: 'map[] lookup' }); break; }
  }
  return hits;
}

function pyLibraryCosts(text: string, file: IRFile): LibHit[] {
  const hits: LibHit[] = [];
  const add = (re: RegExp, cost: Cost, label: string) => { if (re.test(text)) hits.push({ cost, label }); };
  add(/\bsorted\s*\(|\.sort\s*\(|\b(nlargest|nsmallest)\s*\(/, ONLOGN, 'sort');
  add(/\b(heappush|heappop|heappushpop|heapreplace)\s*\(|\b(bisect_left|bisect_right|bisect)\s*\(/, OLOG, 'heap / bisect');
  add(/\b(heapify|deepcopy|Counter|insort|insort_left|insort_right)\s*\(|\.(index|count|reverse|copy)\s*\(|\.join\s*\(/, ON, 'linear builtin');
  // single-argument aggregates over a collection: sum(nums), max(nums), list(x), set(x)...
  for (const m of text.matchAll(/\b(sum|max|min|any|all|list|set|tuple|dict|reversed|sorted|str)\s*\(/g)) {
    const open = m.index! + m[0].length - 1;
    const close = closeParen(text, open);
    const inner = text.slice(open + 1, close);
    const args = splitArgs(inner);
    if (/\bfor\b/.test(inner)) continue; // comprehension handles it
    if (m[1] === 'str') continue;
    if (args.length === 1 && args[0] && !/^\d/.test(args[0]) && !/^(key|default)=/.test(args[0])) {
      if (m[1] !== 'sorted') hits.push({ cost: ON, label: `${m[1]}() over a collection` });
    }
  }
  // slicing copies: a[i:j], s[::-1]
  if (/\w\s*\[[^\[\]]*:[^\[\]]*\]/.test(text) && !/\blambda\b/.test(text)) hits.push({ cost: ON, label: 'slice copy' });
  // list-specific O(n) ops
  for (const m of text.matchAll(/\b([A-Za-z_]\w*)\s*\.\s*(pop\s*\(\s*0\s*\)|insert\s*\(|remove\s*\()/g)) {
    const kind = file.types.get(m[1]);
    if (kind === 'list' || !kind) hits.push({ cost: ON, label: `list.${m[2].replace(/\s*\(.*$/, '')}() shifts elements` });
  }
  // membership on a list or string
  const noForIn = text.replace(/\bfor\s+[\w\s,()]+\s+in\b/g, ' ');
  for (const m of noForIn.matchAll(/\bin\s+([A-Za-z_]\w*)\b(?!\s*[\[(.])/g)) {
    const kind = file.types.get(m[1]);
    if (kind === 'list' || kind === 'str') hits.push({ cost: ON, label: `"in ${m[1]}" scans a ${kind}` });
  }
  for (const m of text.matchAll(/\b([A-Za-z_]\w*)\s*\.\s*(add|remove|discard|__getitem__)\s*\(/g)) {
    if (file.types.get(m[1]) === 'sorted') hits.push({ cost: OLOG, label: 'SortedList op' });
  }
  return hits;
}

function closeParen(s: string, open: number): number {
  let depth = 0;
  for (let k = open; k < s.length; k++) {
    if (s[k] === '(') depth++;
    else if (s[k] === ')' && --depth === 0) return k;
  }
  return s.length;
}

/** Python comprehensions / generator expressions: each `for .. in X` multiplies. */
function comprehensionCost(text: string): { cost: Cost; why: string } | undefined {
  if (!/[\[({][^\]})]*\bfor\b/.test(text)) return undefined;
  let cost = O1;
  const parts: string[] = [];
  for (const m of text.matchAll(/\bfor\s+[\w\s,()]+?\s+in\s+([^\]})]+?)(?=\s+for\b|\s+if\b|[\]})]|$)/g)) {
    const r = pythonIterable(m[1].trim()) ?? { iter: ON, why: '' };
    cost = mul(cost, r.iter);
    parts.push(isConst(r.iter) ? 'constant' : format(r.iter));
  }
  if (isConst(cost)) return undefined;
  return { cost, why: `comprehension (${parts.join(' × ')})` };
}

// ---------------------------------------------------------------- analysis

export function analyzeSource(src: string, lang: Lang): FileResult {
  const file = lang === 'cpp' ? parseCpp(src) : parsePython(src);
  return analyzeFile(file);
}

export function analyzeFile(file: IRFile): FileResult {
  const memo = new Map<IRFunction, { total: Eval; result: FunctionResult }>();
  const inProgress = new Set<IRFunction>();
  const byName = new Map<string, IRFunction[]>();
  for (const f of file.functions) byName.set(f.name, [...(byName.get(f.name) ?? []), f]);

  const calledFns = (text: string, self: IRFunction): IRFunction[] => {
    const out: IRFunction[] = [];
    for (const m of text.matchAll(/(?:\bself\s*\.\s*|\bthis\s*->\s*)?\b([A-Za-z_]\w*)\s*\(/g)) {
      const name = m[1];
      if (name === self.name || self.aliases.includes(name)) continue;
      // Only bare calls or self./this-> calls refer to our own functions (not obj.method()).
      const before = text.slice(Math.max(0, m.index! - 2), m.index!);
      if (!m[0].startsWith('self') && !m[0].startsWith('this') && /(\.|->)\s*$/.test(before)) continue;
      const fs = byName.get(name);
      if (fs) out.push(...fs.filter((f) => f !== self));
    }
    return out;
  };

  const selfCallRe = (fn: IRFunction) => {
    const names = [fn.name, ...fn.aliases].map((n) => n.replace(/[^\w]/g, ''));
    return new RegExp(`(?:^|[^\\w.>]|\\bself\\s*\\.\\s*|\\bthis\\s*->\\s*)(?:${names.join('|')})\\s*\\(`, 'g');
  };

  function analyzeFn(fn: IRFunction): { total: Eval; result: FunctionResult } {
    const cached = memo.get(fn);
    if (cached) return cached;
    if (inProgress.has(fn)) {
      return { total: ZERO, result: { name: fn.name, line: fn.line, endLine: fn.endLine, cost: O1, complexity: 'O(1)', summary: 'mutual recursion (not analyzed)', notes: [] } };
    }
    inProgress.add(fn);

    const text = fn.text;
    const markedVisited =
      /\b(visited|visit|seen|vis|used)\w*\b/i.test(text) ||
      /\w+\s*\[[^\]]+\]\s*\[[^\]]+\]\s*=[^=]/.test(text) && /\b(grid|board|g|mat|matrix|image|land|rooms|heights)\w*\s*\[/.test(text);
    const memoized =
      fn.decorators.some((d) => /@(functools\.)?(cache|lru_cache)\b/.test(d)) ||
      /\bif\b[^\n]*\b(memo|dp|cache|mem|f)\w*\b/.test(text) && /\b(memo|dp|cache|mem)\w*\s*(\[|\.(count|find|contains|get)\b|\s+in\b)|\bin\s+(memo|dp|cache|mem)\w*/.test(text);

    const ctx: Ctx = { fn, file, notes: [], loops: [], selfCalls: [], visitedRecursion: markedVisited || memoized };
    const selfRe = selfCallRe(fn);

    const stmtCost = (text: string, line: number, isReturn: boolean): Eval => {
      let perCall = O1;
      let amortized = O1;
      const lib = file.lang === 'cpp' ? cppLibraryCosts(text, file) : pyLibraryCosts(text, file);
      for (const h of lib) {
        perCall = max(perCall, h.cost);
        ctx.notes.push({ line, label: `${h.label} ${format(h.cost)}`, detail: `${h.label}: ${format(h.cost)}` });
      }
      if (file.lang === 'python') {
        const c = comprehensionCost(text);
        if (c) {
          perCall = max(perCall, c.cost);
          ctx.notes.push({ line, label: `${c.why.split(' (')[0]} ${format(c.cost)}`, detail: `${c.why}: ${format(c.cost)}` });
        }
      }
      for (const callee of calledFns(text, fn)) {
        const r = analyzeFn(callee);
        perCall = max(perCall, r.total.perCall);
        amortized = max(amortized, r.total.amortized);
        const tot = max(r.total.perCall, r.total.amortized);
        if (!isConst(tot)) {
          const am = cmp(r.total.amortized, r.total.perCall) > 0;
          ctx.notes.push({
            line,
            label: `${callee.name}() ${format(tot)}${am ? ' total' : ''}`,
            detail: am
              ? `calls ${callee.name}(), which costs ${format(tot)} in total across all calls (it memoizes or marks visited states)`
              : `calls ${callee.name}(), which costs ${format(tot)}`,
          });
        }
      }
      selfRe.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = selfRe.exec(text))) {
        const open = text.indexOf('(', m.index + m[0].length - 1);
        const args = text.slice(open + 1, closeParen(text, open));
        const lp = ctx.loops[ctx.loops.length - 1];
        ctx.selfCalls.push({
          args,
          inLoop: lp?.node,
          loopIter: lp?.iter,
          isReturn,
          stmtKey: `${line}:${text}`,
          afterText: lp ? lp.node.bodyText.slice(lp.node.bodyText.indexOf(text.slice(0, 20)) + 1) : '',
        });
      }
      return { perCall, amortized };
    };

    const evalNodes = (nodes: IRNode[]): Eval => {
      let perCall = O1, amortized = O1;
      for (const n of nodes) {
        const e = evalNode(n);
        perCall = max(perCall, e.perCall);
        amortized = max(amortized, e.amortized);
      }
      return { perCall, amortized };
    };

    const evalNode = (n: IRNode): Eval => {
      if (n.kind === 'stmt') return stmtCost(n.text, n.line, /^\s*return\b/.test(n.text));
      if (n.kind === 'block') {
        const c = n.cond ? stmtCost(n.cond, n.line, false) : ZERO;
        const b = evalNodes(n.body);
        return { perCall: max(c.perCall, b.perCall), amortized: max(c.amortized, b.amortized) };
      }
      // loop
      const { iter, why, amortizedHint } = forIterations(n, ctx, file.lang);
      const headerText = n.loopKind === 'for' ? `${n.init};${n.cond};${n.update}` : n.loopKind === 'foreach' ? n.iter ?? '' : n.cond ?? '';
      const queueLoop = (n.loopKind === 'while' || n.loopKind === 'do') && /processes each item|pushed and popped/.test(why);
      const head = stmtCost(headerText, n.line, false);
      ctx.loops.push({ node: n, iter, queueLoop });
      const body = evalNodes(n.body);
      ctx.loops.pop();
      const perIter = max(body.perCall, head.perCall);
      let res: Eval;
      if (amortizedHint) {
        // This loop's iterations are shared across the enclosing loop: charge them once, not per outer iteration.
        res = { perCall: max(head.perCall, body.perCall), amortized: max(mul(ON, perIter), body.amortized, head.amortized) };
      } else {
        res = { perCall: mul(iter, perIter), amortized: max(body.amortized, head.amortized) };
      }
      const here = max(res.perCall, res.amortized);
      ctx.notes.push({
        line: n.line,
        label: amortizedHint ? 'amortized' : iterNote(iter),
        detail: `${n.loopKind === 'while' || n.loopKind === 'do' ? 'while loop' : 'loop'}: ${why}${amortizedHint ? '' : ` → ${isConst(iter) ? 'O(1)' : format(iter)} iterations`}`,
        cost: format(here),
      });
      return res;
    };

    const body = evalNodes(fn.body);
    let total: Eval = body;
    let summary = describe(body.perCall);

    // ---- recursion
    if (ctx.selfCalls.length) {
      const W = body.perCall; // work per call, excluding the recursive calls themselves
      const calls = ctx.selfCalls;
      const allArgs = calls.map((c) => c.args).join(' | ');
      const varying = fn.params.filter((p, idx) =>
        calls.some((c) => {
          const a = splitArgs(c.args)[idx];
          return a !== undefined && a.replace(/\s/g, '') !== p;
        }),
      );
      const k = Math.max(1, varying.length);
      const tree = /(->|\.)\s*(left|right|next|children)\b/.test(allArgs);
      const inLoop = calls.filter((c) => c.inLoop);
      const unmarks = inLoop.some((c) => /(=\s*false\b|=\s*False\b|\.(remove|discard|pop|pop_back|erase)\s*\(|\bswap\s*\(|=\s*0\s*;|-=\s*1)/.test(c.afterText));
      const halving = /(\/\s*2|>>\s*1|\/\/\s*2|\bmid\b)/.test(allArgs);
      let rec: Cost;
      let why: string;

      if ((memoized || (markedVisited && !unmarks)) && !tree) {
        rec = mul(poly(k), W);
        why = memoized
          ? `memoized recursion: about n${k > 1 ? sup(k) : ''} distinct states (${varying.join(', ') || 'one argument'} vary) × ${format(W)} work each`
          : `DFS that marks visited states: each of about n${k > 1 ? sup(k) : ''} states is expanded once × ${format(W)} work each`;
        total = { perCall: O1, amortized: max(rec, body.amortized) };
        summary = why;
      } else if (tree) {
        rec = mul(ON, W);
        why = `recursion over a tree/list: each of the n nodes is visited once × ${format(W)} work each`;
        total = { perCall: rec, amortized: body.amortized };
        summary = why;
      } else if (inLoop.length) {
        const loop = inLoop[0];
        const it = loop.loopIter ?? ON;
        const fromParam = loop.inLoop!.loopKind === 'for'
          ? fn.params.some((p) => new RegExp(`=\\s*${p}\\b`).test(loop.inLoop!.init ?? ''))
          : fn.params.some((p) => new RegExp(`range\\(\\s*${p}\\b`).test(loop.inLoop!.iter ?? ''));
        if (isConst(it)) {
          const b = constBranching(loop.inLoop!);
          rec = mul(expo(b), W);
          why = `backtracking with a constant branching factor (${b === 4 ? 'about 4' : b}) at each of up to n levels`;
        } else if (fromParam) {
          rec = mul(expo(2), W);
          why = 'backtracking where each element is either taken or skipped (subsets/combinations): 2ⁿ branches';
        } else {
          rec = mul(FACT, W);
          why = 'backtracking that tries every remaining choice at each level (permutations / N-Queens style): n! branches (worst case could be higher without pruning)';
        }
        total = { perCall: rec, amortized: body.amortized };
        summary = why;
      } else {
        // Plain recursion. Calls in separate `return` statements are alternatives; only one runs.
        const stmts = new Set(calls.map((c) => c.stmtKey));
        const exclusive = calls.every((c) => c.isReturn) && stmts.size === calls.length;
        const a = exclusive ? 1 : calls.length;
        const d = W.n, l = W.log;
        if (halving) {
          const c = Math.log2(a);
          if (W.exp > 1 || W.fact) rec = W;
          else if (Math.abs(d - c) < 1e-9) rec = poly(d, l + 1);
          else if (d < c) rec = poly(c);
          else rec = W;
          why = `divide and conquer: ${a} recursive call${a > 1 ? 's' : ''} on half the input, ${format(W)} work per call (Master theorem)`;
        } else if (a === 1) {
          rec = mul(ON, W);
          why = `linear recursion: depth n, ${format(W)} work per level`;
        } else {
          rec = mul(expo(a), W);
          why = `${a} recursive calls per invocation without memoization, each shrinking the input by a constant: ${a}ⁿ calls (add memoization to fix)`;
        }
        total = { perCall: rec, amortized: body.amortized };
        summary = why;
      }
      ctx.notes.push({ line: fn.line, label: 'recursive', detail: why });
    }

    const cost = max(total.perCall, total.amortized);
    const result: FunctionResult = {
      name: fn.name,
      line: fn.line,
      endLine: fn.endLine,
      cost,
      complexity: format(cost),
      summary,
      notes: dedupeNotes(ctx.notes),
    };
    inProgress.delete(fn);
    const r = { total, result };
    memo.set(fn, r);
    return r;
  }

  const functions = file.functions.map((f) => analyzeFn(f).result);
  return { lang: file.lang, functions };
}

function constBranching(loop: LoopNode): number {
  const m = (loop.cond ?? '').match(/<\s*=?\s*(\d+)/) ?? (loop.iter ?? '').match(/^range\(\s*(\d+)\s*\)$/);
  if (m) return Math.max(2, Number(m[1]) + ((loop.cond ?? '').includes('<=') ? 1 : 0));
  const lit = (loop.iter ?? '').match(/^\[(.*)\]$|^\{(.*)\}$/);
  if (lit) return Math.max(2, splitArgs(lit[1] ?? lit[2]).length);
  return 4;
}

const SUP: Record<string, string> = { '2': '²', '3': '³', '4': '⁴', '5': '⁵' };
function sup(k: number) {
  return SUP[String(k)] ?? `^${k}`;
}

function describe(c: Cost): string {
  if (isConst(c)) return 'no loops that depend on input size';
  return 'from the loops and calls below';
}

function dedupeNotes(notes: Note[]): Note[] {
  const seen = new Set<string>();
  return notes
    .filter((n) => {
      const k = `${n.line}|${n.label}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.line - b.line);
}

/** The function LeetCode calls, if known; otherwise the most expensive one. */
export function overall(res: FileResult, entry?: string): FunctionResult | undefined {
  const fs = res.functions;
  if (!fs.length) return undefined;
  const e = entry ? fs.find((f) => f.name === entry) : undefined;
  if (e) return e;
  return fs.reduce((a, b) => (cmp(b.cost, a.cost) > 0 ? b : a));
}
