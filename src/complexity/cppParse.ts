import { IRFile, IRFunction, IRNode } from './ir';

/** Blank out comments, string/char literal contents and preprocessor lines, keeping offsets and newlines. */
export function stripCpp(src: string): string {
  const out = src.split('');
  const n = src.length;
  let i = 0;
  const blank = (a: number, b: number) => {
    for (let k = a; k < b && k < n; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  let lineStart = true;
  while (i < n) {
    const c = src[i];
    if (lineStart && /\s/.test(c) && c !== '\n') { i++; continue; }
    if (lineStart && c === '#') {
      let j = i;
      while (j < n && src[j] !== '\n') j++;
      blank(i, j);
      i = j;
      continue;
    }
    lineStart = c === '\n';
    if (c === '/' && src[i + 1] === '/') {
      let j = i;
      while (j < n && src[j] !== '\n') j++;
      blank(i, j);
      i = j;
    } else if (c === '/' && src[i + 1] === '*') {
      const j = src.indexOf('*/', i + 2);
      const e = j < 0 ? n : j + 2;
      blank(i, e);
      i = e;
    } else if (c === 'R' && src[i + 1] === '"') {
      const m = src.slice(i).match(/^R"([^(]*)\(/);
      const end = m ? src.indexOf(`)${m[1]}"`, i) : -1;
      const e = end < 0 ? n : end + m![1].length + 2;
      blank(i + 2, e - 1);
      i = e;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      blank(i + 1, j);
      i = j + 1;
    } else i++;
  }
  return out.join('');
}

const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

/** Index of the bracket matching the one at `i`. */
export function matchBracket(s: string, i: number): number {
  const open = s[i];
  const close = OPEN[open];
  let depth = 0;
  for (let k = i; k < s.length; k++) {
    if (s[k] === open) depth++;
    else if (s[k] === close && --depth === 0) return k;
  }
  return s.length - 1;
}

const CONTROL = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'sizeof', 'else', 'do', 'decltype', 'alignof', 'static_assert', 'new', 'delete', 'throw']);

function lineOf(lineStarts: number[], off: number): number {
  let lo = 0, hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid] <= off) lo = mid; else hi = mid - 1;
  }
  return lo; // 0-based
}

function paramNames(params: string): string[] {
  const parts: string[] = [];
  let depth = 0, cur = '';
  for (const ch of params) {
    if ('<([{'.includes(ch)) depth++;
    if ('>)]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts
    .map((p) => p.split('=')[0].trim())
    .map((p) => p.match(/([A-Za-z_]\w*)\s*(\[[^\]]*\])*\s*$/)?.[1] ?? '')
    .filter((x) => x && x !== 'void');
}

/** Collect container types of declared names: vector, set, map, unordered_map, priority_queue, string... */
function collectTypes(s: string): Map<string, string> {
  const types = new Map<string, string>();
  const re = /\b(unordered_map|unordered_set|unordered_multimap|unordered_multiset|multimap|multiset|map|set|priority_queue|vector|deque|queue|stack|list|string|bitset)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    let k = m.index + m[0].length;
    while (k < s.length && /\s/.test(s[k])) k++;
    if (s[k] === '<') {
      let depth = 0;
      for (; k < s.length; k++) {
        if (s[k] === '<') depth++;
        else if (s[k] === '>' && --depth === 0) { k++; break; }
      }
    }
    // read declarators: [&*]* name [ (..) | {..} | = .. ] , name ...
    const rest = s.slice(k, k + 200);
    const decl = rest.match(/^\s*[&*\s]*([A-Za-z_]\w*)/);
    if (decl && !CONTROL.has(decl[1])) {
      const literalInit = /^\s*[&*\s]*[A-Za-z_]\w*\s*(=\s*)?\{\s*[{"'\d]/.test(rest) && !/^\s*[&*\s]*[A-Za-z_]\w*\s*\{\s*\d+\s*\}/.test(rest);
      types.set(decl[1], literalInit ? 'constmap' : m[1]);
    }
    const more = rest.split(/[;)]/)[0];
    for (const d of more.matchAll(/,\s*[&*]*\s*([A-Za-z_]\w*)\s*(?=[,;=({]|$)/g)) types.set(d[1], m[1]);
  }
  return types;
}

export function parseCpp(src: string): IRFile {
  const s = stripCpp(src);
  const lineStarts = [0];
  for (let i = 0; i < s.length; i++) if (s[i] === '\n') lineStarts.push(i + 1);
  const line = (off: number) => lineOf(lineStarts, off);

  interface Raw { name: string; aliases: string[]; params: string[]; open: number; close: number; start: number; isMethod: boolean }
  const raws: Raw[] = [];

  // Named lambdas: auto dfs = [&](int i) -> int { ... };   function<int(int)> dfs = [&](...) {...}
  const lam = /([A-Za-z_]\w*)\s*=\s*\[[^\]]*\]\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = lam.exec(s))) {
    const pOpen = m.index + m[0].length - 1;
    const pClose = matchBracket(s, pOpen);
    const after = s.slice(pClose + 1);
    const hdr = after.match(/^\s*(mutable\s*)?(->\s*[^{;]+)?\{/);
    if (!hdr) continue;
    const open = pClose + 1 + hdr[0].length - 1;
    const params = s.slice(pOpen + 1, pClose);
    const aliases: string[] = [];
    const selfP = params.match(/^\s*(?:this\s+)?auto\s*&{0,2}\s*([A-Za-z_]\w*)/);
    if (selfP) aliases.push(selfP[1]);
    raws.push({ name: m[1], aliases, params: paramNames(params), open, close: matchBracket(s, open), start: m.index, isMethod: false });
  }

  // Ordinary functions / methods / constructors.
  const fn = /([A-Za-z_~]\w*)\s*\(/g;
  while ((m = fn.exec(s))) {
    const name = m[1];
    if (CONTROL.has(name)) continue;
    const before = s.slice(Math.max(0, m.index - 3), m.index).trim();
    if (before.endsWith('.') || before.endsWith('->') || before.endsWith('=')) continue;
    const pOpen = m.index + m[0].length - 1;
    const pClose = matchBracket(s, pOpen);
    const after = s.slice(pClose + 1, pClose + 400);
    const hdr = after.match(/^\s*(?:const\s*)?(?:noexcept\s*)?(?:override\s*)?(?:final\s*)?(?:->\s*[\w:<>,\s*&]+?\s*)?(?::\s*[^;{}]*?(?:\([^()]*\)|\{[^{}]*\})(?:\s*,\s*[^;{}]*?(?:\([^()]*\)|\{[^{}]*\}))*\s*)?\{/);
    if (!hdr) continue;
    // A call followed by a block (e.g. a macro) would also match; require a type-ish token or class context before the name.
    const prefix = s.slice(Math.max(0, m.index - 80), m.index);
    if (!/([\w>&*:\]]\s+[&*]*\s*|[&*]\s*|^\s*|\n\s*|[{};]\s*)$/.test(prefix)) continue;
    const open = pClose + hdr[0].length;
    const close = matchBracket(s, open);
    if (raws.some((r) => r.open === open)) continue;
    raws.push({ name, aliases: [], params: paramNames(s.slice(pOpen + 1, pClose)), open, close, start: m.index, isMethod: true });
    fn.lastIndex = open + 1; // allow nested lambdas to be found by the lambda pass only
  }

  // Remove functions nested inside other non-lambda functions' parameter lists etc. (none expected) and sort.
  raws.sort((a, b) => a.open - b.open);

  const functions: IRFunction[] = raws.map((r) => {
    // Blank nested named lambdas out of this function's body; they are analyzed on their own.
    let body = s.slice(0, r.close);
    for (const o of raws) {
      if (o !== r && o.start > r.open && o.close < r.close) {
        const a = o.start, b = o.close + 1;
        body = body.slice(0, a) + body.slice(a, b).replace(/[^\n]/g, ' ') + body.slice(b);
      }
    }
    return {
      name: r.name,
      aliases: r.aliases,
      line: line(r.start),
      endLine: line(r.close),
      params: r.params,
      text: body.slice(r.open + 1, r.close),
      body: parseBlock(body, r.open + 1, r.close, line),
      decorators: [],
      isMethod: r.isMethod,
    };
  });

  return { lang: 'cpp', functions, types: collectTypes(s) };
}

const KW = /^(for|while|do|if|else|switch|try|catch)\b/;

function parseBlock(s: string, start: number, end: number, line: (o: number) => number): IRNode[] {
  const nodes: IRNode[] = [];
  let i = start;
  while (i < end) {
    while (i < end && /[\s;]/.test(s[i])) i++;
    if (i >= end) break;
    const r = parseOne(s, i, end, line);
    if (r.node) nodes.push(r.node);
    i = Math.max(r.next, i + 1);
  }
  return nodes;
}

function parseOne(s: string, i: number, end: number, line: (o: number) => number): { node?: IRNode; next: number } {
  if (s[i] === '{') {
    const j = Math.min(matchBracket(s, i), end);
    return { node: { kind: 'block', line: line(i), body: parseBlock(s, i + 1, j, line) }, next: j + 1 };
  }
  if (s[i] === '}') return { next: i + 1 };
  const kw = s.slice(i, i + 10).match(KW)?.[1];
  if (kw === 'for' || kw === 'while' || kw === 'if' || kw === 'switch' || kw === 'catch') {
    const p = s.indexOf('(', i);
    if (p < 0 || p >= end) return { next: end };
    const pc = matchBracket(s, p);
    const header = s.slice(p + 1, pc).trim();
    const bodyStart = skipWs(s, pc + 1);
    const b = parseOne(s, bodyStart, end, line);
    const body = b.node ? (b.node.kind === 'block' && !b.node.cond ? b.node.body : [b.node]) : [];
    const bodyText = s.slice(bodyStart, b.next);
    if (kw === 'for') {
      const parts = splitTop(header, ';');
      if (parts.length === 3) {
        return { node: { kind: 'loop', loopKind: 'for', line: line(i), header, init: parts[0].trim(), cond: parts[1].trim(), update: parts[2].trim(), body, bodyText }, next: b.next };
      }
      const colon = findRangeColon(header);
      return {
        node: { kind: 'loop', loopKind: 'foreach', line: line(i), header, target: header.slice(0, colon).trim(), iter: header.slice(colon + 1).trim(), body, bodyText },
        next: b.next,
      };
    }
    if (kw === 'while') return { node: { kind: 'loop', loopKind: 'while', line: line(i), header, cond: header, body, bodyText }, next: b.next };
    // if / switch / catch: a block with a condition; handle a following else
    let next = b.next;
    const nodes: IRNode[] = [{ kind: 'block', line: line(i), cond: header, body }];
    const after = skipWs(s, next);
    if (kw === 'if' && s.slice(after, after + 4) === 'else' && !/\w/.test(s[after + 4] ?? '')) {
      const e = parseOne(s, skipWs(s, after + 4), end, line);
      if (e.node) nodes.push(e.node);
      next = e.next;
    }
    return { node: nodes.length === 1 ? nodes[0] : { kind: 'block', line: line(i), body: nodes }, next };
  }
  if (kw === 'do') {
    const bodyStart = skipWs(s, i + 2);
    const b = parseOne(s, bodyStart, end, line);
    const w = s.indexOf('while', b.next);
    const p = s.indexOf('(', w);
    const pc = matchBracket(s, p);
    const header = s.slice(p + 1, pc).trim();
    const body = b.node ? (b.node.kind === 'block' ? b.node.body : [b.node]) : [];
    return { node: { kind: 'loop', loopKind: 'do', line: line(i), header, cond: header, body, bodyText: s.slice(bodyStart, b.next) }, next: pc + 1 };
  }
  if (kw === 'else') return parseOne(s, skipWs(s, i + 4), end, line);
  if (kw === 'try') return parseOne(s, skipWs(s, i + 3), end, line);

  // Plain statement: up to ';' at depth 0.
  let depth = 0, k = i;
  for (; k < end; k++) {
    const c = s[k];
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) break;
      depth--;
    } else if (c === ';' && depth === 0) break;
  }
  return { node: { kind: 'stmt', line: line(i), text: s.slice(i, k).trim() }, next: k + 1 };
}

function skipWs(s: string, i: number): number {
  while (i < s.length && /\s/.test(s[i])) i++;
  return i;
}

function splitTop(s: string, sep: string): string[] {
  const parts: string[] = [];
  let depth = 0, cur = '';
  for (const c of s) {
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) depth--;
    if (c === sep && depth === 0) { parts.push(cur); cur = ''; } else cur += c;
  }
  parts.push(cur);
  return parts;
}

function findRangeColon(h: string): number {
  let depth = 0;
  for (let k = 0; k < h.length; k++) {
    const c = h[k];
    if ('([{<'.includes(c)) depth++;
    if (')]}>'.includes(c)) depth--;
    if (c === ':' && depth <= 0 && h[k + 1] !== ':' && h[k - 1] !== ':') return k;
  }
  return h.length;
}
