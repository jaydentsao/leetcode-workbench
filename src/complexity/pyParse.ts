import { IRFile, IRFunction, IRNode } from './ir';

/** Blank comments and string contents (keeping quotes and newlines) so brackets/colons are reliable. */
export function stripPython(src: string): string {
  const out = src.split('');
  const n = src.length;
  const blank = (a: number, b: number) => {
    for (let k = a; k < b && k < n; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  let i = 0;
  while (i < n) {
    const c = src[i];
    if (c === '#') {
      let j = i;
      while (j < n && src[j] !== '\n') j++;
      blank(i, j);
      i = j;
    } else if (c === '"' || c === "'") {
      const triple = src.slice(i, i + 3) === c.repeat(3);
      if (triple) {
        const j = src.indexOf(c.repeat(3), i + 3);
        const e = j < 0 ? n : j;
        blank(i + 3, e);
        i = e + 3;
      } else {
        let j = i + 1;
        while (j < n && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
        blank(i + 1, j);
        i = j + 1;
      }
    } else i++;
  }
  return out.join('');
}

interface LLine { indent: number; text: string; line: number }

function logicalLines(s: string): LLine[] {
  const raw = s.split('\n');
  const res: LLine[] = [];
  let buf = '', startLine = -1, indent = 0, depth = 0;
  raw.forEach((l, idx) => {
    if (startLine < 0) {
      if (!l.trim()) return;
      startLine = idx;
      indent = l.match(/^\s*/)![0].replace(/\t/g, '    ').length;
      buf = l.trim();
    } else buf += ' ' + l.trim();
    for (const c of l) {
      if ('([{'.includes(c)) depth++;
      if (')]}'.includes(c)) depth = Math.max(0, depth - 1);
    }
    if (depth > 0 || buf.endsWith('\\')) {
      if (buf.endsWith('\\')) buf = buf.slice(0, -1);
      return;
    }
    res.push({ indent, text: buf, line: startLine });
    buf = '';
    startLine = -1;
  });
  if (startLine >= 0) res.push({ indent, text: buf, line: startLine });
  return res;
}

/** Position of the colon that ends a compound statement header, or -1. */
function headerColon(t: string): number {
  let depth = 0;
  for (let k = 0; k < t.length; k++) {
    const c = t[k];
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ':' && depth === 0 && t[k + 1] !== '=') {
      // skip lambda colons
      const head = t.slice(0, k);
      if (/\blambda\b[^:]*$/.test(head)) continue;
      return k;
    }
  }
  return -1;
}

const COMPOUND = /^(for|async\s+for|while|if|elif|else|try|except|finally|with|async\s+with|match|case|def|async\s+def|class)\b/;

function paramNames(p: string): string[] {
  const parts: string[] = [];
  let depth = 0, cur = '';
  for (const ch of p) {
    if ('([{'.includes(ch)) depth++;
    if (')]}'.includes(ch)) depth--;
    if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts
    .map((x) => x.split(/[:=]/)[0].replace(/^\*+/, '').trim())
    .filter((x) => x && x !== 'self' && x !== 'cls' && x !== '/' && x !== '*');
}

export function parsePython(src: string): IRFile {
  const s = stripPython(src);
  const lines = logicalLines(s);
  const functions: IRFunction[] = [];
  const types = new Map<string, string>();

  // Build blocks recursively. `def` nodes are lifted out into `functions`.
  function block(from: number, indent: number, pendingDecorators: string[] = []): { nodes: IRNode[]; next: number } {
    const nodes: IRNode[] = [];
    let i = from;
    let decorators: string[] = pendingDecorators;
    while (i < lines.length && lines[i].indent >= indent) {
      const L = lines[i];
      if (L.indent > indent) { i++; continue; } // stray deeper line; tolerate
      const t = L.text;
      if (t.startsWith('@')) { decorators.push(t); i++; continue; }
      collectTypes(t, types);
      const kw = t.match(COMPOUND)?.[1]?.replace(/\s+/g, ' ');
      const colon = kw ? headerColon(t) : -1;
      if (!kw || colon < 0) {
        nodes.push({ kind: 'stmt', line: L.line, text: t });
        decorators = [];
        i++;
        continue;
      }
      const header = t.slice(kw.length, colon).trim();
      const inline = t.slice(colon + 1).trim();
      let body: IRNode[];
      let next: number;
      let endLine = L.line;
      if (inline) {
        body = inline.split(/;\s*/).map((x) => ({ kind: 'stmt' as const, line: L.line, text: x }));
        next = i + 1;
      } else {
        const childIndent = i + 1 < lines.length && lines[i + 1].indent > indent ? lines[i + 1].indent : indent + 1;
        const r = block(i + 1, childIndent);
        body = r.nodes;
        next = r.next;
        endLine = next - 1 < lines.length && next - 1 > i ? lines[next - 1].line : L.line;
      }
      const bodyText = lines.slice(i + 1, next).map((x) => x.text).join('\n') || inline;

      if (kw === 'def' || kw === 'async def') {
        const m = header.match(/^([A-Za-z_]\w*)\s*\(([\s\S]*)\)\s*(->.*)?$/);
        if (m) {
          for (const p of m[2].split(',')) {
            const pm = p.match(/^\s*([A-Za-z_]\w*)\s*:\s*([^=]+)/);
            if (pm) {
              const ann = pm[2].trim();
              if (/^(List|list)\b/.test(ann)) types.set(pm[1], 'list');
              else if (/^str\b/.test(ann)) types.set(pm[1], 'str');
              else if (/^(Set|set|Dict|dict)\b/.test(ann)) types.set(pm[1], 'hash');
            }
          }
          functions.push({
            name: m[1],
            aliases: [],
            line: L.line,
            endLine,
            params: paramNames(m[2]),
            text: bodyText,
            body,
            decorators,
            isMethod: /\bself\b/.test(m[2].split(',')[0] ?? ''),
          });
        }
      } else if (kw === 'class') {
        // methods were lifted already
      } else if (kw === 'for' || kw === 'async for') {
        const fm = header.match(/^([\s\S]+?)\s+in\s+([\s\S]+)$/);
        nodes.push({ kind: 'loop', loopKind: 'foreach', line: L.line, header, target: fm?.[1].trim(), iter: fm?.[2].trim() ?? header, body, bodyText });
      } else if (kw === 'while') {
        nodes.push({ kind: 'loop', loopKind: 'while', line: L.line, header, cond: header, body, bodyText });
      } else {
        nodes.push({ kind: 'block', line: L.line, cond: header || undefined, body });
      }
      decorators = [];
      i = next;
    }
    return { nodes, next: i };
  }

  block(0, lines.length ? lines[0].indent : 0);
  functions.sort((a, b) => a.line - b.line);
  return { lang: 'python', functions, types };
}

function collectTypes(t: string, types: Map<string, string>) {
  const m = t.match(/^(?:self\.)?([A-Za-z_]\w*)\s*(?::\s*[^=]+)?=\s*(.+)$/);
  if (!m || m[2].startsWith('=')) return;
  const rhs = m[2].trim();
  if (/^\{\s*["'\d][^}]*:/.test(rhs)) {
    types.set(m[1], 'constmap');
  } else if (/^(set\(|\{\s*\}|dict\(|defaultdict\(|Counter\(|collections\.(defaultdict|Counter)\(|\{[^:]*\}|\{.*:)/.test(rhs)) {
    types.set(m[1], 'hash');
  } else if (/^(\[|list\()/.test(rhs)) types.set(m[1], 'list');
  else if (/^(deque\(|collections\.deque\()/.test(rhs)) types.set(m[1], 'deque');
  else if (/^SortedList\(|^SortedDict\(|^SortedSet\(/.test(rhs)) types.set(m[1], 'sorted');
}
